import { WebAudioDriver, IWebAudioInsert } from '../../WebAudioDriver.js';
import {
  SPATIAL_BASS_ANCHOR_GAIN,
  SPATIAL_CROSSOVER_HZ,
  SPATIAL_HAAS_DELAYS_SEC,
  SPATIAL_ITD_BASE_SEC,
  SPATIAL_RAMP_TIME_CONSTANT_SEC,
  SPATIAL_REFL_LPF_MAX_HZ,
  SPATIAL_REFL_TAP_DELAYS_SEC,
  SPATIAL_REFL_TAP_GAINS,
  Spatial8DEngine,
  computeSpatial8DValues,
  smoothSpatialParam,
} from './Spatial8DEngine.js';
import {
  SPATIAL_8D_STORAGE_KEY,
  loadSpatial8DState,
  saveSpatial8DState,
} from './spatial8DPersistence.js';
import {
  DEFAULT_SPATIAL_8D_PARAMS,
  getSpatial8DMode,
  sanitizeSpatial8DParams,
} from './types.js';

interface RecordedParamCall {
  op:
    | 'cancelAndHoldAtTime'
    | 'cancelScheduledValues'
    | 'setValueAtTime'
    | 'linearRampToValueAtTime'
    | 'setTargetAtTime';
  args: number[];
}

function createMockAudioParam(initialValue: number, withCancelAndHold: boolean) {
  const calls: RecordedParamCall[] = [];
  const param: any = {
    value: initialValue,
    calls,
    cancelScheduledValues: (t: number) => {
      calls.push({ op: 'cancelScheduledValues', args: [t] });
    },
    setValueAtTime: (v: number, t: number) => {
      calls.push({ op: 'setValueAtTime', args: [v, t] });
      param.value = v;
    },
    linearRampToValueAtTime: (v: number, t: number) => {
      calls.push({ op: 'linearRampToValueAtTime', args: [v, t] });
      param.value = v;
    },
    setTargetAtTime: (target: number, startTime: number, timeConstant: number) => {
      calls.push({ op: 'setTargetAtTime', args: [target, startTime, timeConstant] });
      param.value = target;
    },
  };
  if (withCancelAndHold) {
    param.cancelAndHoldAtTime = (t: number) => {
      calls.push({ op: 'cancelAndHoldAtTime', args: [t] });
    };
  }
  return param;
}

function createMockNode(kind: string, withCancelAndHold = true) {
  const connections: Array<{ dest: any; output?: number; input?: number }> = [];
  let disconnectCount = 0;
  let stopCount = 0;
  const startTimestamps: number[] = [];

  const node: any = {
    kind,
    connections,
    get connectedTo() {
      return connections.map((c) => c.dest);
    },
    get disconnectCount() {
      return disconnectCount;
    },
    get stopCount() {
      return stopCount;
    },
    get startTimestamps() {
      return startTimestamps;
    },
    connect: (dest: any, output?: number, input?: number) => {
      connections.push({ dest, output, input });
      return dest;
    },
    disconnect: (target?: any) => {
      disconnectCount++;
      if (target) {
        for (let i = connections.length - 1; i >= 0; i--) {
          if (connections[i].dest === target) {
            connections.splice(i, 1);
          }
        }
      } else {
        connections.length = 0;
      }
    },
  };

  if (kind === 'gain') {
    node.gain = createMockAudioParam(1.0, withCancelAndHold);
  } else if (kind === 'biquad') {
    node.type = 'lowpass';
    node.frequency = createMockAudioParam(350, withCancelAndHold);
    node.Q = createMockAudioParam(1.0, withCancelAndHold);
    node.gain = createMockAudioParam(0, withCancelAndHold);
  } else if (kind === 'delay') {
    node.delayTime = createMockAudioParam(0, withCancelAndHold);
  } else if (kind === 'panner') {
    node.pan = createMockAudioParam(0, withCancelAndHold);
  } else if (kind === 'oscillator') {
    node.type = 'sine';
    node.frequency = createMockAudioParam(440, withCancelAndHold);
    node.periodicWave = null;
    node.setPeriodicWave = (wave: any) => {
      node.periodicWave = wave;
    };
    node.start = (when = 0) => {
      startTimestamps.push(when);
    };
    node.stop = () => {
      stopCount++;
    };
  }

  return node;
}

function createMockAudioContext(sampleRate = 48000, withCancelAndHold = true) {
  const sourceNodes: any[] = [];
  const periodicWaves: any[] = [];

  const ctx: any = {
    sampleRate,
    currentTime: 8.5,
    state: 'running',
    destination: { kind: 'destination' },
    sourceNodes,
    periodicWaves,
    createGain: () => createMockNode('gain', withCancelAndHold),
    createBiquadFilter: () => createMockNode('biquad', withCancelAndHold),
    createDelay: (_maxDelayTime?: number) => createMockNode('delay', withCancelAndHold),
    createStereoPanner: () => createMockNode('panner', withCancelAndHold),
    createChannelSplitter: (_count?: number) => createMockNode('splitter', withCancelAndHold),
    createChannelMerger: (_count?: number) => createMockNode('merger', withCancelAndHold),
    createOscillator: () => createMockNode('oscillator', withCancelAndHold),
    createPeriodicWave: (real: Float32Array, imag: Float32Array) => {
      const wave = { real: Array.from(real), imag: Array.from(imag) };
      periodicWaves.push(wave);
      return wave;
    },
    createMediaElementSource: () => {
      const s = createMockNode('source', withCancelAndHold);
      sourceNodes.push(s);
      return s;
    },
    resume: async () => {},
  };

  return ctx;
}

function createMockAudioElement() {
  return {
    volume: 1.0,
    currentTime: 0,
    duration: 180,
    src: '',
    crossOrigin: '',
    addEventListener: () => {},
    removeEventListener: () => {},
    removeAttribute: () => {},
    load: () => {},
    play: async () => {},
    pause: () => {},
  };
}

async function runTests() {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST ISOLATO MODULO SPATIAL 8D/16D (src/addons/spatial-8d/)');
  console.log('══════════════════════════════════════════════════════════════════\n');

  let passed = 0;
  let total = 0;

  function assert(condition: boolean, msg: string) {
    total++;
    if (condition) {
      console.log(`  ✔ [PASS] ${msg}`);
      passed++;
    } else {
      console.error(`  ✖ [FAIL] ${msg}`);
      process.exitCode = 1;
    }
  }

  const prevWindow = (globalThis as any).window;

  try {
    // -----------------------------------------------------------------
    // TEST 1: True Bypass a 0%
    // -----------------------------------------------------------------
    console.log('[TEST 1] True Bypass a 0% (Dry=1.0, Wet=0.0, LFO=0, Preamp=1.0)');
    const ctx1 = createMockAudioContext(48000);
    const engine1 = new Spatial8DEngine(ctx1, { intensity: 0, lastNonZeroIntensity: 35 });
    const n1 = engine1.getNodes() as any;

    assert(getSpatial8DMode(0) === 'off', '0% corrisponde a modalità off');
    assert(n1.dryGain.gain.value === 1.0 && n1.wetGain.gain.value === 0.0, 'A 0%: dry=1.0, wet=0.0');
    assert(
      n1.panDepthGain.gain.value === 0 &&
        n1.itdDepthGainL.gain.value === 0 &&
        n1.itdDepthGainR.gain.value === 0 &&
        n1.reflectionsGain.gain.value === 0 &&
        n1.layer16dGain.gain.value === 0 &&
        n1.preampTrim.gain.value === 1.0,
      'A 0%: tutte le profondità spaziali/riverbero sono a 0 e preamp Trim è 1.0'
    );
    engine1.dispose();

    // -----------------------------------------------------------------
    // TEST 2: Crossover LR24 a 130 Hz in fase, delay 0.3ms e gain 0.707
    // -----------------------------------------------------------------
    console.log('\n[TEST 2] Crossover LR24 130 Hz in fase + allineamento 0.3 ms + gain 0.707');
    const ctx2 = createMockAudioContext(48000);
    const engine2 = new Spatial8DEngine(ctx2, { intensity: 40, lastNonZeroIntensity: 40 });
    const n2 = engine2.getNodes() as any;

    assert(
      n2.lowLp1.type === 'lowpass' &&
        n2.lowLp2.type === 'lowpass' &&
        n2.lowLp1.frequency.value === SPATIAL_CROSSOVER_HZ &&
        n2.lowLp2.frequency.value === SPATIAL_CROSSOVER_HZ &&
        Math.abs(n2.lowLp1.Q.value - Math.SQRT1_2) < 0.0001 &&
        Math.abs(n2.lowLp2.Q.value - Math.SQRT1_2) < 0.0001,
      'Ramo bassi usa due lowpass in cascata a 130 Hz con Q=0.707 (LR24)'
    );
    assert(
      n2.lowLp1.connectedTo.includes(n2.lowLp2) &&
        n2.lowLp2.connectedTo.includes(n2.bassAlignDelay) &&
        n2.bassAlignDelay.connectedTo.includes(n2.bassAnchorGain) &&
        n2.bassAnchorGain.connectedTo.includes(n2.wetMixSum),
      'Topologia bassi: lowLp1 -> lowLp2 -> bassAlignDelay -> bassAnchorGain -> wetMixSum'
    );
    assert(
      Math.abs(n2.bassAlignDelay.delayTime.value - SPATIAL_ITD_BASE_SEC) < 1e-6,
      'bassAlignDelay impostato esattamente a 0.0003 s (0.3 ms)'
    );
    assert(
      Math.abs(n2.bassAnchorGain.gain.value - SPATIAL_BASS_ANCHOR_GAIN) < 1e-6 &&
        n2.bassAnchorGain.gain.value > 0,
      'bassAnchorGain impostato a +0.707 (nessuna inversione -1.0)'
    );
    assert(
      n2.highHp1.type === 'highpass' &&
        n2.highHp2.type === 'highpass' &&
        n2.highHp1.frequency.value === SPATIAL_CROSSOVER_HZ &&
        n2.highHp2.frequency.value === SPATIAL_CROSSOVER_HZ &&
        n2.highHp1.connectedTo.includes(n2.highHp2),
      'Ramo medio-alti usa due highpass in cascata a 130 Hz (LR24)'
    );
    engine2.dispose();

    // -----------------------------------------------------------------
    // TEST 3: Orbita 360° sincronizzata Seno + Coseno, ITD e Nyquist
    // -----------------------------------------------------------------
    console.log('\n[TEST 3] Orbita 360° sincronizzata Seno + Coseno, ITD 0..0.6ms e Nyquist');
    const ctx3 = createMockAudioContext(44100);
    const engine3 = new Spatial8DEngine(ctx3, { intensity: 100, lastNonZeroIntensity: 100 });
    const n3 = engine3.getNodes() as any;

    assert(n3.orbitLfo.type === 'sine', 'orbitLfo utilizza onda sinusoidale');
    assert(
      n3.shadowLfo.periodicWave &&
        n3.shadowLfo.periodicWave.real[0] === 0 &&
        n3.shadowLfo.periodicWave.real[1] === 1 &&
        n3.shadowLfo.periodicWave.imag[0] === 0 &&
        n3.shadowLfo.periodicWave.imag[1] === 0,
      'shadowLfo utilizza PeriodicWave coseno sfasata di 90° rispetto a orbitLfo'
    );
    assert(
      n3.orbitLfo.frequency.value === n3.shadowLfo.frequency.value &&
        n3.orbitLfo.startTimestamps[0] === n3.shadowLfo.startTimestamps[0],
      'orbitLfo e shadowLfo condividono esattamente frequenza e timestamp di avvio'
    );
    assert(
      Math.abs(n3.itdDepthGainL.gain.value + n3.itdDepthGainR.gain.value) < 1e-9 &&
        n3.itdBaseSec === undefined &&
        n3.itdDelayL.delayTime.value === 0.0003 &&
        n3.itdDelayL.delayTime.value + Math.abs(n3.itdDepthGainL.gain.value) <= 0.000600001 &&
        n3.itdDelayL.delayTime.value - Math.abs(n3.itdDepthGainL.gain.value) >= -1e-9,
      'Modulazione ITD in controfase L/R contenuta rigorosamente in 0..0.6 ms'
    );

    const vals44k = computeSpatial8DValues({ intensity: 100 }, 44100);
    const vals48k = computeSpatial8DValues({ intensity: 100 }, 48000);
    assert(
      vals44k.maxSafeHeadShadowHz < 22050 && vals48k.maxSafeHeadShadowHz === 18000,
      `headShadowLpf clampato sotto Nyquist (44.1k -> ${vals44k.maxSafeHeadShadowHz} Hz, 48k -> ${vals48k.maxSafeHeadShadowHz} Hz)`
    );
    engine3.dispose();

    // -----------------------------------------------------------------
    // TEST 4: Early Reflections Feedforward (4 tap paralleli L/R, zero feedback)
    // -----------------------------------------------------------------
    console.log('\n[TEST 4] Early Reflections feedforward (4 tap paralleli L/R, zero loop)');
    const ctx4 = createMockAudioContext(48000);
    const engine4 = new Spatial8DEngine(ctx4, { intensity: 75, lastNonZeroIntensity: 75 });
    const n4 = engine4.getNodes() as any;

    assert(n4.reflDelays.length === 4 && n4.reflTapGains.length === 4, 'Presenti 4 tap paralleli per Early Reflections');
    let tapConfigOk = true;
    for (let i = 0; i < 4; i++) {
      const delayNode = n4.reflDelays[i];
      const tapGain = n4.reflTapGains[i];
      const connToMerger = tapGain.connections.find((c: any) => c.dest === n4.reflMerger);
      if (
        Math.abs(delayNode.delayTime.value - SPATIAL_REFL_TAP_DELAYS_SEC[i]) > 1e-6 ||
        Math.abs(tapGain.gain.value - SPATIAL_REFL_TAP_GAINS[i]) > 1e-6 ||
        !n4.reflInput.connectedTo.includes(delayNode) ||
        !delayNode.connectedTo.includes(tapGain) ||
        !connToMerger ||
        connToMerger.input !== i % 2
      ) {
        tapConfigOk = false;
      }
    }
    assert(tapConfigOk, '4 tap feedforward (11/17/23/31ms, gain 0.42/0.30/0.20/0.13) cablati alternati su L/R');

    const hasFeedback =
      n4.reflMerger.connectedTo.includes(n4.reflInput) ||
      n4.reflLpf.connectedTo.includes(n4.reflInput) ||
      n4.reflectionsGain.connectedTo.includes(n4.reflInput) ||
      n4.reflTapGains.some((g: any) => g.connectedTo.includes(n4.reflInput));
    assert(!hasFeedback, 'Zero connessioni di feedback verso reflInput');
    assert(
      n4.reflMerger.connectedTo.includes(n4.reflLpf) &&
        Math.abs(n4.reflLpf.frequency.value - SPATIAL_REFL_LPF_MAX_HZ) < 1e-6 &&
        n4.reflLpf.connectedTo.includes(n4.reflectionsGain) &&
        n4.reflectionsGain.connectedTo.includes(n4.wetMixSum),
      'Uscita Early Reflections passa attraverso reflLpf (4.5 kHz) -> reflectionsGain -> wetMixSum'
    );
    engine4.dispose();

    // -----------------------------------------------------------------
    // TEST 5: Progressione continua 8D (1-50%) -> 16D (51-100%) e Auto-Headroom
    // -----------------------------------------------------------------
    console.log('\n[TEST 5] Progressione continua 8D -> 16D, Haas e Auto-Headroom');
    const v50 = computeSpatial8DValues({ intensity: 50 }, 48000);
    const v51 = computeSpatial8DValues({ intensity: 51 }, 48000);
    const v100 = computeSpatial8DValues({ intensity: 100 }, 48000);

    assert(getSpatial8DMode(50) === '8d' && v50.layer16dGain === 0 && v50.secondaryPanDepth === 0, 'A 50% (8D): strato 16D ancora a 0');
    assert(
      getSpatial8DMode(51) === '16d' && v51.layer16dGain > 0 && v51.layer16dGain < 0.02,
      'A 51% (16D): transizione continua senza scalini sullo strato secondario'
    );
    assert(
      v100.layer16dGain === 0.42 &&
        v100.secondaryPanDepth < 0 &&
        Math.abs(v50.headroomDb - -1.5) < 1e-6 &&
        Math.abs(v100.headroomDb - -3.0) < 1e-6,
      'Auto-Headroom progressivo (-1.5 dB a 50%, -3.0 dB a 100%) e contro-orbita 16D attiva'
    );

    const ctx5 = createMockAudioContext(48000);
    const engine5 = new Spatial8DEngine(ctx5, { intensity: 100, lastNonZeroIntensity: 100 });
    const n5 = engine5.getNodes() as any;
    assert(
      Math.abs(n5.haasDelayL.delayTime.value - SPATIAL_HAAS_DELAYS_SEC[0]) < 1e-6 &&
        Math.abs(n5.haasDelayR.delayTime.value - SPATIAL_HAAS_DELAYS_SEC[1]) < 1e-6,
      'Strato 16D usa ritardi Haas 6 ms (L) e 14 ms (R)'
    );
    engine5.dispose();

    // -----------------------------------------------------------------
    // TEST 6: Rampe Chromium, hardening NaN/Infinity/-0/array e persistenza
    // -----------------------------------------------------------------
    console.log('\n[TEST 6] Rampe Chromium, sanitizzazione NaN/Infinity/-0/array e persistenza');
    const pHold = createMockAudioParam(0.1, true);
    smoothSpatialParam(pHold, 0.7, 10.0);
    assert(
      pHold.calls.length === 2 &&
        pHold.calls[0].op === 'cancelAndHoldAtTime' &&
        pHold.calls[1].op === 'setTargetAtTime' &&
        pHold.calls[1].args[2] === SPATIAL_RAMP_TIME_CONSTANT_SEC,
      'Con cancelAndHoldAtTime: cancelAndHoldAtTime -> setTargetAtTime'
    );

    const pFallback = createMockAudioParam(Number.NaN, false);
    smoothSpatialParam(pFallback, Number.NaN, 5.0);
    smoothSpatialParam(pFallback, Number.POSITIVE_INFINITY, 5.0);
    assert(pFallback.calls.length === 0, 'smoothSpatialParam ignora target non finiti');

    smoothSpatialParam(pFallback, -0, Number.NaN, 0);
    assert(
      pFallback.calls.length === 3 &&
        pFallback.calls[0].op === 'cancelScheduledValues' &&
        pFallback.calls[1].op === 'setValueAtTime' &&
        Object.is(pFallback.calls[1].args[0], 0) &&
        Object.is(pFallback.calls[2].args[0], 0) &&
        pFallback.calls[2].args[2] === SPATIAL_RAMP_TIME_CONSTANT_SEC,
      'Fallback normalizza param.value NaN, now NaN, timeConstant <= 0 e -0 -> +0'
    );

    const badArr = sanitizeSpatial8DParams([] as any);
    const badVals = sanitizeSpatial8DParams({
      intensity: Number.NaN,
      lastNonZeroIntensity: Number.POSITIVE_INFINITY,
    });
    const clampedVals = sanitizeSpatial8DParams({ intensity: -0, lastNonZeroIntensity: 999 });
    assert(
      badArr.intensity === 0 &&
        badVals.intensity === 0 &&
        badVals.lastNonZeroIntensity === DEFAULT_SPATIAL_8D_PARAMS.lastNonZeroIntensity &&
        Object.is(clampedVals.intensity, 0) &&
        clampedVals.lastNonZeroIntensity === 100,
      'sanitizeSpatial8DParams gestisce array, NaN, Infinity, -0 e clamping'
    );

    const store = new Map<string, string>([
      ['aura_player_session_v1', '{"volume":80}'],
      ['aura_dsp_tone_v1', '{"presetId":"warm"}'],
    ]);
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
    };
    saveSpatial8DState({ intensity: 68, lastNonZeroIntensity: 68 });
    assert(
      store.has(SPATIAL_8D_STORAGE_KEY) &&
        store.get('aura_player_session_v1') === '{"volume":80}' &&
        store.get('aura_dsp_tone_v1') === '{"presetId":"warm"}',
      'Persistenza isolata su aura_spatial_8d_v1 senza toccare sessione o dsp-tone'
    );
    const reloaded = loadSpatial8DState();
    assert(reloaded.intensity === 68 && reloaded.lastNonZeroIntensity === 68, 'Stato Spatial 8D/16D ricaricato correttamente');
    store.set(SPATIAL_8D_STORAGE_KEY, '{broken_json');
    assert(loadSpatial8DState().intensity === 0, 'JSON corrotto gestito con fallback sicuro');
    delete (globalThis as any).window;

    // -----------------------------------------------------------------
    // TEST 7: dispose() idempotente (stop LFO, cancelScheduledValues, disconnect)
    // -----------------------------------------------------------------
    console.log('\n[TEST 7] dispose() idempotente con stop LFO e cancellazione automazioni');
    const ctx7 = createMockAudioContext(48000, false);
    const engine7 = new Spatial8DEngine(ctx7, { intensity: 85, lastNonZeroIntensity: 85 });
    const n7 = engine7.getNodes() as any;

    engine7.dispose();
    const oscStopped =
      n7.orbitLfo.stopCount === 1 && n7.shadowLfo.stopCount === 1 && n7.secondaryLfo.stopCount === 1;
    const wetDisconn = n7.wetGain.disconnectCount;
    const cancelCount = n7.wetGain.gain.calls.filter((c: RecordedParamCall) => c.op === 'cancelScheduledValues').length;

    let doubleThrew = false;
    try {
      engine7.dispose();
      engine7.updateParams({ intensity: 25 });
    } catch {
      doubleThrew = true;
    }

    assert(oscStopped, 'dispose() ferma tutti e 3 gli oscillatori LFO');
    assert(cancelCount >= 1 && wetDisconn === 1, 'dispose() cancella le automazioni e scollega i nodi');
    assert(
      !doubleThrew &&
        n7.orbitLfo.stopCount === 1 &&
        n7.wetGain.disconnectCount === wetDisconn,
      'Doppia chiamata a dispose() e updateParams post-dispose strettamente idempotenti'
    );

    // -----------------------------------------------------------------
    // TEST 8: Concatenazione in serie tramite WebAudioDriver (senza modificarlo)
    // -----------------------------------------------------------------
    console.log('\n[TEST 8] Concatenazione in serie di 2 IWebAudioInsert tramite WebAudioDriver');
    const ctx8 = createMockAudioContext(48000);
    (globalThis as any).window = {
      AudioContext: class {
        constructor() {
          return ctx8;
        }
      },
      dispatchEvent: () => {},
    };

    const driver8 = new WebAudioDriver(createMockAudioElement() as any);
    const driverGain8 = driver8.getGainNode() as any;
    const source8 = ctx8.sourceNodes[0];

    let disposedA = false;
    const insertA: IWebAudioInsert = {
      input: createMockNode('gain'),
      output: createMockNode('gain'),
      dispose: () => {
        disposedA = true;
      },
    };
    const engineB = new Spatial8DEngine(ctx8, { intensity: 45, lastNonZeroIntensity: 45 });

    driver8.setInsertEffect(() => {
      (insertA.output as any).connect(engineB.input);
      return {
        input: insertA.input,
        output: engineB.output,
        dispose: () => {
          (insertA.output as any).disconnect();
          insertA.dispose?.();
          engineB.dispose();
        },
      };
    });

    assert(
      source8.connectedTo.includes(insertA.input) &&
        (insertA.output as any).connectedTo.includes(engineB.input) &&
        (engineB.output as any).connectedTo.includes(driverGain8),
      'Catena in serie: source -> insertA -> Spatial8DEngine -> gainNode'
    );

    driver8.setInsertEffect(null);
    assert(
      disposedA &&
        (engineB.getNodes().output as any).disconnectCount >= 1 &&
        source8.connectedTo.length === 1 &&
        source8.connectedTo[0] === driverGain8,
      'setInsertEffect(null) smonta tutta la catena e ripristina collegamento diretto'
    );
  } finally {
    if (prevWindow !== undefined) {
      (globalThis as any).window = prevWindow;
    } else {
      delete (globalThis as any).window;
    }
  }

  console.log('\n==================================================================');
  console.log(`  RISULTATO TEST SPATIAL 8D/16D: ${passed}/${total} superati`);
  console.log('==================================================================');
}

runTests().catch((err) => {
  console.error('Errore inatteso durante i test Spatial 8D/16D:', err);
  process.exitCode = 1;
});
