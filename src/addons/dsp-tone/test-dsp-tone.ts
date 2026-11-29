import { WebAudioDriver } from '../../WebAudioDriver.js';
import {
  DspToneEngine,
  DSP_RAMP_TIME_CONSTANT_SEC,
  computeEffectiveToneValues,
  smoothParam,
} from './DspToneEngine.js';
import {
  DSP_STORAGE_KEY,
  loadDspToneState,
  saveDspToneState,
} from './dspTonePersistence.js';
import { DEFAULT_DSP_PARAMS, DspToneParams, sanitizeDspParams } from './types.js';

interface RecordedParamCall {
  op: 'cancelAndHoldAtTime' | 'cancelScheduledValues' | 'setValueAtTime' | 'linearRampToValueAtTime' | 'setTargetAtTime';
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
  const connectedTo: any[] = [];
  let disconnectCount = 0;
  const node: any = {
    kind,
    connectedTo,
    get disconnectCount() {
      return disconnectCount;
    },
    connect: (dest: any) => {
      connectedTo.push(dest);
      return dest;
    },
    disconnect: (target?: any) => {
      disconnectCount++;
      if (target) {
        const idx = connectedTo.indexOf(target);
        if (idx !== -1) connectedTo.splice(idx, 1);
      } else {
        connectedTo.length = 0;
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
  }
  return node;
}

function createMockAudioContext(sampleRate = 48000, withCancelAndHold = true) {
  const createdGains: any[] = [];
  const createdBiquads: any[] = [];
  const sourceNodes: any[] = [];

  const ctx: any = {
    sampleRate,
    currentTime: 4.25,
    state: 'running',
    destination: { kind: 'destination' },
    createGain: () => {
      const g = createMockNode('gain', withCancelAndHold);
      createdGains.push(g);
      return g;
    },
    createBiquadFilter: () => {
      const b = createMockNode('biquad', withCancelAndHold);
      createdBiquads.push(b);
      return b;
    },
    createMediaElementSource: () => {
      const s = createMockNode('source', withCancelAndHold);
      sourceNodes.push(s);
      return s;
    },
    resume: async () => {},
    createdGains,
    createdBiquads,
    sourceNodes,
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
  console.log('   TEST ISOLATO MODULO DSP TONE INSERT (src/addons/dsp-tone/)');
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
    // TEST 1: WebAudioDriver senza insert resta identico all'originale
    // -----------------------------------------------------------------
    console.log('[TEST 1] WebAudioDriver senza insert mantiene collegamento diretto');
    const ctx1 = createMockAudioContext(48000);
    (globalThis as any).window = {
      AudioContext: class {
        constructor() {
          return ctx1;
        }
      },
      dispatchEvent: () => {},
    };
    const driverDefault = new WebAudioDriver(createMockAudioElement() as any);
    assert(driverDefault.getActiveInsert() === null, 'getActiveInsert() è null senza insert collegato');
    assert(
      ctx1.sourceNodes[0].connectedTo.length === 1 &&
        ctx1.sourceNodes[0].connectedTo[0] === driverDefault.getGainNode(),
      'mediaSourceNode connesso direttamente a gainNode'
    );

    // -----------------------------------------------------------------
    // TEST 2: Pre-play setInsertEffect legge sempre i parametri più recenti
    // -----------------------------------------------------------------
    console.log('\n[TEST 2] Registrazione pre-play di setInsertEffect con cattura parametri aggiornati');
    delete (globalThis as any).window;
    const lazyElem = createMockAudioElement();
    const driverLazy = new WebAudioDriver(lazyElem as any);
    let mutableParams: DspToneParams = { ...DEFAULT_DSP_PARAMS };

    driverLazy.setInsertEffect((ctx) => new DspToneEngine(ctx, mutableParams));
    assert(driverLazy.getAudioContext() === null, 'AudioContext ancora null prima di play()');

    // L'utente modifica EQ e disattiva bypass prima del primo Play
    mutableParams = { ...mutableParams, bypass: false, lowDb: 4, tiltDb: -1 };

    const ctx2 = createMockAudioContext(48000);
    (globalThis as any).window = {
      AudioContext: class {
        constructor() {
          return ctx2;
        }
      },
      dispatchEvent: () => {},
    };

    await driverLazy.play();
    const activeAfterPlay = driverLazy.getActiveInsert() as DspToneEngine | null;
    assert(activeAfterPlay !== null, 'Insert creato automaticamente al primo play()');
    assert(
      Math.abs((activeAfterPlay?.getNodes().lowNode.gain.value ?? 0) - 5) < 0.001,
      'Insert pre-play ha letto lowDb(+4) - tiltDb(-1) = +5 dB'
    );
    assert(
      activeAfterPlay?.getNodes().wetGain.gain.value === 1.0 &&
        activeAfterPlay?.getNodes().dryGain.gain.value === 0.0,
      'Insert pre-play con bypass=false esegue crossfade su wet=1.0, dry=0.0'
    );

    // -----------------------------------------------------------------
    // TEST 3: Cablaggio serie, no hot-swap ridondante e rimozione pulita
    // -----------------------------------------------------------------
    console.log('\n[TEST 3] Cablaggio in serie, deduplica hot-swap e setInsertEffect(null)');
    const ctx3 = createMockAudioContext(48000);
    (globalThis as any).window = {
      AudioContext: class {
        constructor() {
          return ctx3;
        }
      },
      dispatchEvent: () => {},
    };
    const driver3 = new WebAudioDriver(createMockAudioElement() as any);
    const driverGain = driver3.getGainNode() as any;
    const sourceNode3 = ctx3.sourceNodes[0];

    let factoryCalls = 0;
    let lastEngine: DspToneEngine | null = null;
    const stableFactory = (ctx: AudioContext) => {
      factoryCalls++;
      lastEngine = new DspToneEngine(ctx, { ...DEFAULT_DSP_PARAMS, bypass: false, lowDb: 3 });
      return lastEngine;
    };

    driver3.setInsertEffect(stableFactory);
    driver3.setInsertEffect(stableFactory);
    assert(factoryCalls === 1, 'Chiamare setInsertEffect con la stessa factory non causa hot-swap');
    assert(
      sourceNode3.connectedTo.length === 1 && sourceNode3.connectedTo[0] === lastEngine!.input,
      'Sorgente collegata a engine.input'
    );
    const engineOutput = lastEngine!.output as any;
    assert(
      engineOutput.connectedTo.length === 1 && engineOutput.connectedTo[0] === driverGain,
      'engine.output collegato a gainNode del driver'
    );

    driver3.setInsertEffect(null);
    assert(driver3.getActiveInsert() === null, 'setInsertEffect(null) azzera activeInsert');
    assert(engineOutput.disconnectCount >= 1, 'dispose() ha scollegato i nodi interni dell insert');
    assert(
      sourceNode3.connectedTo.length === 1 && sourceNode3.connectedTo[0] === driverGain,
      'setInsertEffect(null) ripristina collegamento diretto mediaSourceNode -> gainNode'
    );

    // -----------------------------------------------------------------
    // TEST 4: LPF Nyquist safety (44.1 kHz vs 48 kHz) e True Bypass Dry/Wet
    // -----------------------------------------------------------------
    console.log('\n[TEST 4] Sicurezza LPF Nyquist (44.1/48 kHz) e crossfade Dry/Wet');
    const tone44k = computeEffectiveToneValues({ ...DEFAULT_DSP_PARAMS, lpfEnabled: false }, 44100);
    const tone48k = computeEffectiveToneValues({ ...DEFAULT_DSP_PARAMS, lpfEnabled: false }, 48000);
    assert(
      Math.abs(tone44k.lpfFreqHz - 44100 * 0.49) < 0.01 && tone44k.lpfFreqHz < 22050,
      `LPF off a 44.1 kHz limitato sotto Nyquist (${tone44k.lpfFreqHz.toFixed(1)} Hz)`
    );
    assert(
      tone48k.lpfFreqHz === 22000,
      `LPF off a 48 kHz limitato a 22000 Hz (${tone48k.lpfFreqHz} Hz)`
    );

    const ctx4 = createMockAudioContext(44100);
    const engine4 = new DspToneEngine(ctx4, { ...DEFAULT_DSP_PARAMS, bypass: true });
    const n4 = engine4.getNodes();
    assert(n4.dryGain.gain.value === 1.0 && n4.wetGain.gain.value === 0.0, 'In bypass all avvio: dry=1.0, wet=0.0');

    engine4.updateParams({ ...DEFAULT_DSP_PARAMS, bypass: false, lowDb: 2 });
    assert(n4.dryGain.gain.value === 0.0 && n4.wetGain.gain.value === 1.0, 'Attivazione DSP: dry=0.0, wet=1.0');

    engine4.updateParams({ ...DEFAULT_DSP_PARAMS, bypass: true, lowDb: 2 });
    assert(n4.dryGain.gain.value === 1.0 && n4.wetGain.gain.value === 0.0, 'Ritorno in bypass: dry=1.0, wet=0.0');
    engine4.dispose();

    // -----------------------------------------------------------------
    // TEST 5: Rampe Chromium cancelAndHoldAtTime e ordine fallback
    // -----------------------------------------------------------------
    console.log('\n[TEST 5] Verifica rampe Chromium (cancelAndHoldAtTime + fallback)');
    const paramWithHold = createMockAudioParam(0.25, true);
    smoothParam(paramWithHold, 0.8, 12.0);
    assert(
      paramWithHold.calls.length === 2 &&
        paramWithHold.calls[0].op === 'cancelAndHoldAtTime' &&
        paramWithHold.calls[0].args[0] === 12.0 &&
        paramWithHold.calls[1].op === 'setTargetAtTime' &&
        paramWithHold.calls[1].args[0] === 0.8 &&
        paramWithHold.calls[1].args[2] === DSP_RAMP_TIME_CONSTANT_SEC,
      'Con cancelAndHoldAtTime: cancelAndHoldAtTime(now) -> setTargetAtTime(target, now, 0.015)'
    );

    const paramFallback = createMockAudioParam(0.35, false);
    smoothParam(paramFallback, 0.9, 15.0);
    assert(
      paramFallback.calls.length === 3 &&
        paramFallback.calls[0].op === 'cancelScheduledValues' &&
        paramFallback.calls[1].op === 'setValueAtTime' &&
        paramFallback.calls[1].args[0] === 0.35 &&
        paramFallback.calls[1].args[1] === 15.0 &&
        paramFallback.calls[2].op === 'setTargetAtTime' &&
        paramFallback.calls[2].args[0] === 0.9,
      'Senza cancelAndHoldAtTime: cancelScheduledValues -> setValueAtTime(val, now) -> setTargetAtTime'
    );

    // -----------------------------------------------------------------
    // TEST 6: Formula Tilt, clamping [-12, +12] e Auto-Headroom
    // -----------------------------------------------------------------
    console.log('\n[TEST 6] Formula Tilt, clamping [-12, +12] e Auto-Headroom');
    const clampedTilt = computeEffectiveToneValues({
      ...DEFAULT_DSP_PARAMS,
      lowDb: 10,
      highDb: 9,
      tiltDb: -5,
    });
    assert(clampedTilt.effectiveLowDb === 12, 'lowDb(+10) - tiltDb(-5) clampato a +12 dB');
    assert(clampedTilt.effectiveHighDb === 4, 'highDb(+9) + tiltDb(-5) = +4 dB');

    const clampedHigh = computeEffectiveToneValues({
      ...DEFAULT_DSP_PARAMS,
      highDb: 9,
      tiltDb: 5,
    });
    assert(clampedHigh.effectiveHighDb === 12, 'highDb(+9) + tiltDb(+5) clampato a +12 dB');

    const headroomOn = computeEffectiveToneValues({
      ...DEFAULT_DSP_PARAMS,
      lowDb: 6,
      autoHeadroom: true,
    });
    assert(
      Math.abs(headroomOn.preampLinear - Math.pow(10, -6 / 20)) < 0.0001,
      `Auto-Headroom attivo con +6 dB attenua preamp a ${headroomOn.preampLinear.toFixed(4)} (-6 dB)`
    );

    const headroomOff = computeEffectiveToneValues({
      ...DEFAULT_DSP_PARAMS,
      lowDb: 6,
      autoHeadroom: false,
    });
    assert(headroomOff.preampLinear === 1.0, 'Auto-Headroom disattivato mantiene preamp unitario 1.0');

    // -----------------------------------------------------------------
    // TEST 7: Persistenza isolata (aura_dsp_tone_v1) e clamping difensivo
    // -----------------------------------------------------------------
    console.log('\n[TEST 7] Persistenza isolata su localStorage (aura_dsp_tone_v1)');
    const store = new Map<string, string>([['aura_player_session_v1', '{"volume":77}']]);
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
    };

    saveDspToneState({
      presetId: 'warm',
      params: { ...DEFAULT_DSP_PARAMS, bypass: false, lowDb: 999, hpfFreqHz: 5 },
    });

    assert(store.has(DSP_STORAGE_KEY), 'Stato salvato su chiave dedicata aura_dsp_tone_v1');
    assert(
      store.get('aura_player_session_v1') === '{"volume":77}',
      'Chiave sessione principale aura_player_session_v1 completamente intatta'
    );

    const reloaded = loadDspToneState();
    assert(reloaded.presetId === 'warm', 'Preset ripristinato correttamente');
    assert(reloaded.params.lowDb === 12 && reloaded.params.hpfFreqHz === 20, 'Clamping difensivo su load (999->12, 5->20)');

    store.set(DSP_STORAGE_KEY, '{corrupted_json');
    const corruptedFallback = loadDspToneState();
    assert(
      corruptedFallback.presetId === 'flat' && corruptedFallback.params.bypass === true,
      'JSON corrotto gestito con fallback sicuro'
    );

    delete (globalThis as any).window;
    const headlessFallback = loadDspToneState();
    assert(
      headlessFallback.presetId === 'flat' && headlessFallback.params.bypass === true,
      'Assenza di window/localStorage gestita senza eccezioni'
    );

    // -----------------------------------------------------------------
    // TEST 8: Hardening sanitizeDspParams, localStorage corrotto e smoothParam
    // -----------------------------------------------------------------
    console.log('\n[TEST 8] Hardening sanitizeDspParams e smoothParam su NaN/Infinity/-0/array');
    const arraySanitized = sanitizeDspParams([] as any);
    assert(
      arraySanitized.bypass === true && arraySanitized.lowDb === 0 && arraySanitized.autoHeadroom === true,
      'Array passato a sanitizeDspParams ricade sui default'
    );

    const malformedSanitized = sanitizeDspParams({
      bypass: 'false' as any,
      lowDb: Number.NaN,
      midDb: Number.POSITIVE_INFINITY,
      highDb: -0.01,
      tiltDb: Number.NEGATIVE_INFINITY,
      hpfEnabled: 1 as any,
      hpfFreqHz: '80' as any,
      lpfEnabled: null as any,
      lpfFreqHz: Number.NaN,
      autoHeadroom: 'no' as any,
    });
    assert(
      malformedSanitized.bypass === true &&
        malformedSanitized.hpfEnabled === false &&
        malformedSanitized.lpfEnabled === false &&
        malformedSanitized.autoHeadroom === true,
      'Booleani malformati ricadono rigorosamente sui default booleani'
    );
    assert(
      malformedSanitized.lowDb === 0 &&
        malformedSanitized.midDb === 0 &&
        malformedSanitized.tiltDb === 0 &&
        malformedSanitized.hpfFreqHz === 30 &&
        malformedSanitized.lpfFreqHz === 18000,
      'NaN, ±Infinity e stringhe numeriche ricadono sui default finiti'
    );
    assert(
      Object.is(malformedSanitized.highDb, 0),
      'Quantizzazione attorno allo zero (-0.01) normalizza -0 in +0'
    );

    store.set(
      DSP_STORAGE_KEY,
      JSON.stringify({
        presetId: 'custom',
        params: { lowDb: null, midDb: 'bad', bypass: 0, hpfFreqHz: null },
      })
    );
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
    };
    const loadedMalformed = loadDspToneState();
    assert(
      loadedMalformed.params.lowDb === 0 &&
        loadedMalformed.params.midDb === 0 &&
        loadedMalformed.params.bypass === true &&
        loadedMalformed.params.hpfFreqHz === 30,
      'Persistenza con campi NaN/null/stringhe ripristina valori sicuri'
    );
    delete (globalThis as any).window;

    const guardedParam = createMockAudioParam(Number.NaN, false);
    smoothParam(guardedParam, Number.NaN, 5.0);
    smoothParam(guardedParam, Number.POSITIVE_INFINITY, 5.0);
    assert(
      guardedParam.calls.length === 0,
      'smoothParam ignora targetValue NaN/Infinity senza chiamare Web Audio API'
    );

    smoothParam(guardedParam, 3.5, Number.NaN, -1);
    const setValCall = guardedParam.calls.find((c: RecordedParamCall) => c.op === 'setValueAtTime');
    const setTargetCall = guardedParam.calls.find((c: RecordedParamCall) => c.op === 'setTargetAtTime');
    assert(
      Boolean(setValCall) &&
        Number.isFinite(setValCall!.args[0]) &&
        setValCall!.args[0] === 3.5 &&
        setValCall!.args[1] === 0 &&
        Boolean(setTargetCall) &&
        setTargetCall!.args[0] === 3.5 &&
        setTargetCall!.args[1] === 0 &&
        setTargetCall!.args[2] === DSP_RAMP_TIME_CONSTANT_SEC,
      'smoothParam normalizza param.value NaN, now NaN e timeConstant <= 0 prima di setValueAtTime/setTargetAtTime'
    );

    // -----------------------------------------------------------------
    // TEST 9: dispose() cancella automazioni, scollega tutti i nodi ed è idempotente
    // -----------------------------------------------------------------
    console.log('\n[TEST 9] dispose() completo e doppia chiamata idempotente');
    const ctx9 = createMockAudioContext(48000, false);
    const engine9 = new DspToneEngine(ctx9, { ...DEFAULT_DSP_PARAMS, bypass: false, lowDb: 4 });
    const nodes9 = engine9.getNodes();

    const modulatedParams9 = [
      nodes9.dryGain.gain,
      nodes9.wetGain.gain,
      nodes9.preampTrim.gain,
      nodes9.hpfNode.frequency,
      nodes9.lowNode.gain,
      nodes9.midNode.gain,
      nodes9.highNode.gain,
      nodes9.lpfNode.frequency,
    ] as any[];
    const allNodes9 = [
      nodes9.input,
      nodes9.dryGain,
      nodes9.preampTrim,
      nodes9.hpfNode,
      nodes9.lowNode,
      nodes9.midNode,
      nodes9.highNode,
      nodes9.lpfNode,
      nodes9.wetGain,
      nodes9.output,
    ] as any[];

    const cancelCountBeforeDispose = modulatedParams9.map(
      (p) => p.calls.filter((c: RecordedParamCall) => c.op === 'cancelScheduledValues').length
    );

    engine9.dispose();
    const cancelCountAfterFirst = modulatedParams9.map(
      (p) => p.calls.filter((c: RecordedParamCall) => c.op === 'cancelScheduledValues').length
    );
    const allParamsCancelled = cancelCountAfterFirst.every(
      (count, idx) => count === cancelCountBeforeDispose[idx] + 1
    );
    const allNodesDisconnected = allNodes9.every((n) => n.disconnectCount === 1);
    assert(allParamsCancelled, 'dispose() chiama cancelScheduledValues su tutti gli 8 AudioParam modulati');
    assert(allNodesDisconnected, 'dispose() chiama disconnect() su tutti i 10 nodi interni');

    let doubleDisposeThrew = false;
    try {
      engine9.dispose();
      engine9.updateParams({ ...DEFAULT_DSP_PARAMS, bypass: false, highDb: 6 });
    } catch {
      doubleDisposeThrew = true;
    }
    const cancelCountAfterSecond = modulatedParams9.map(
      (p) => p.calls.filter((c: RecordedParamCall) => c.op === 'cancelScheduledValues').length
    );
    const allCountsUnchanged =
      cancelCountAfterSecond.every((count, idx) => count === cancelCountAfterFirst[idx]) &&
      allNodes9.every((n) => n.disconnectCount === 1);
    assert(!doubleDisposeThrew, 'Doppia chiamata a dispose() e updateParams post-dispose non lanciano eccezioni');
    assert(allCountsUnchanged, 'Doppia chiamata a dispose() è strettamente idempotente');

    // -----------------------------------------------------------------
    // TEST 10: Rollback atomico WebAudioDriver se output.connect lancia errore
    // -----------------------------------------------------------------
    console.log('\n[TEST 10] Rollback atomico WebAudioDriver su insert difettoso');
    const ctx10 = createMockAudioContext(48000);
    (globalThis as any).window = {
      AudioContext: class {
        constructor() {
          return ctx10;
        }
      },
      dispatchEvent: () => {},
    };
    const driver10 = new WebAudioDriver(createMockAudioElement() as any);
    const gain10 = driver10.getGainNode() as any;
    const source10 = ctx10.sourceNodes[0];

    let faultyDisposed = false;
    const faultyInsert = {
      input: createMockNode('gain'),
      output: {
        connect: () => {
          throw new Error('Simulated connect failure');
        },
        disconnect: () => {},
      },
      dispose: () => {
        faultyDisposed = true;
      },
    };

    driver10.setInsertEffect(() => faultyInsert as any);
    assert(faultyDisposed, 'Rollback WebAudioDriver invoca dispose() sull insert fallito');
    assert(driver10.getActiveInsert() === null, 'activeInsert resta null dopo fallimento cablaggio');
    assert(
      source10.connectedTo.length === 1 && source10.connectedTo[0] === gain10,
      'Rollback ripulisce connessione parziale e ripristina mediaSourceNode -> gainNode'
    );
  } finally {
    if (prevWindow !== undefined) {
      (globalThis as any).window = prevWindow;
    } else {
      delete (globalThis as any).window;
    }
  }

  console.log('\n==================================================================');
  console.log(`  RISULTATO TEST DSP: ${passed}/${total} superati`);
  console.log('==================================================================');
}

runTests().catch((err) => {
  console.error('Errore inatteso durante i test DSP:', err);
  process.exitCode = 1;
});
