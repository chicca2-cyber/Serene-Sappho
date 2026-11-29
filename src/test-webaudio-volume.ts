import { WebAudioDriver } from './WebAudioDriver.js';

async function testWebAudioVolume() {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST DI VERIFICA VOLUME, GAIN NODE E ASSENZA COMPRESSORE');
  console.log('══════════════════════════════════════════════════════════════════\n');

  let passedTests = 0;
  let totalTests = 0;

  function assert(condition: boolean, msg: string) {
    totalTests++;
    if (condition) {
      console.log(`  ✔ [PASS] ${msg}`);
      passedTests++;
    } else {
      console.error(`  ✖ [FAIL] ${msg}`);
      process.exitCode = 1;
    }
  }

  // Setup Mock Web Audio Environment
  let cancelCalled = false;
  let setValueCalled = false;
  let rampCalled = false;
  let rampTargetGain = 0;
  let rampTargetTime = 0;

  const mockGainNode = {
    gain: {
      value: 0.40,
      cancelScheduledValues: (_t: number) => { cancelCalled = true; },
      setValueAtTime: (_v: number, _t: number) => { setValueCalled = true; },
      linearRampToValueAtTime: (v: number, t: number) => {
        rampCalled = true;
        rampTargetGain = v;
        rampTargetTime = t;
      },
    },
    connect: (_dest: any) => {},
  };

  const mockSourceNode = {
    connect: (dest: any) => {
      // Verifica che la connessione sia direttamente al GainNode e non a un DynamicsCompressor
      assert(dest === mockGainNode, '1. Catena audio: sorgente connessa direttamente a GainNode (NESSUN DynamicsCompressorNode)');
    },
  };

  const mockAudioContext = {
    currentTime: 10.5,
    state: 'running',
    destination: {},
    createGain: () => mockGainNode,
    createMediaElementSource: (_elem: any) => mockSourceNode,
    resume: async () => {},
  };

  const mockAudioElement = {
    volume: 1.0,
    currentTime: 0,
    duration: 180,
    src: '',
    crossOrigin: '',
    addEventListener: (_ev: string, _cb: any) => {},
    removeEventListener: (_ev: string, _cb: any) => {},
    removeAttribute: (_attr: string) => {},
    load: () => {},
    play: async () => {},
    pause: () => {},
  };

  (globalThis as any).window = {
    AudioContext: class {
      constructor() {
        return mockAudioContext as any;
      }
    },
    dispatchEvent: () => {},
  };

  // Istanziazione del driver
  const driver = new WebAudioDriver(mockAudioElement as any);

  // =================================================================
  // VERIFICA 1: Assenza di DynamicsCompressorNode
  // =================================================================
  console.log('[TEST 1] Verifica topologia audio: assenza di compressori/AGC');
  assert(driver.getGainNode() === (mockGainNode as any), 'GainNode configurato correttamente nella catena audio');

  // =================================================================
  // VERIFICA 2: Gestione GainNode con 50ms ramp e cancellazione preventiva
  // =================================================================
  console.log('\n[TEST 2] Modifica volume al 40%: verifica cancellazione e rampa');
  cancelCalled = false;
  setValueCalled = false;
  rampCalled = false;

  driver.setVolume(40);

  assert(cancelCalled, 'Eseguito gainNode.gain.cancelScheduledValues(audioContext.currentTime)');
  assert(setValueCalled, 'Eseguito gainNode.gain.setValueAtTime(gainNode.gain.value, audioContext.currentTime)');
  assert(rampCalled, 'Eseguito gainNode.gain.linearRampToValueAtTime');
  assert(Math.abs(rampTargetTime - (mockAudioContext.currentTime + 0.05)) < 0.001, 'Rampa pianificata a esattamente currentTime + 0.05s (50ms)');
  // 40% slider con formula cubica: (0.4)^3 * 0.40 = 0.064 * 0.4 = 0.0256
  assert(Math.abs(rampTargetGain - 0.0256) < 0.0001, 'Gain target corretto calcolato per il 40% (2.56% gain effettivo)');

  // =================================================================
  // VERIFICA 3: Singolo controllo proporzionale (HTMLAudioElement a 1.0)
  // =================================================================
  console.log('\n[TEST 3] Singolo controllo: HTMLAudioElement a guadagno unitario 1.0');
  assert(mockAudioElement.volume === 1.0, 'HTMLAudioElement.volume mantenuto a 1.0 (nessuna doppia attenuazione)');
  assert(Math.abs(rampTargetGain - 0.0256) < 0.0001, 'GainNode è l unico responsabile dell attenuazione proporzionale (0.0256 a slider 40%)');

  // =================================================================
  // VERIFICA 4: Mute e Unmute
  // =================================================================
  console.log('\n[TEST 4] Mute (volume 0%) e Unmute');
  cancelCalled = false;
  setValueCalled = false;
  rampCalled = false;

  driver.setVolume(0);
  assert(mockAudioElement.volume === 0, 'Mute: HTMLAudioElement.volume azzerato (0)');
  assert(cancelCalled, 'Mute: cancelScheduledValues invocato');
  assert(setValueCalled, 'Mute: setValueAtTime invocato');
  assert(rampCalled, 'Mute: linearRampToValueAtTime invocato');
  assert(Math.abs(rampTargetGain - 0) < 0.0001, 'Mute: GainNode target impostato a 0');
  assert(Math.abs(rampTargetTime - (mockAudioContext.currentTime + 0.05)) < 0.001, 'Mute: rampa anti-click 50ms applicata');

  // Unmute al 40%
  cancelCalled = false;
  setValueCalled = false;
  rampCalled = false;

  driver.setVolume(40);
  assert(mockAudioElement.volume === 1.0, 'Unmute: HTMLAudioElement.volume ripristinato a 1.0');
  assert(Math.abs(rampTargetGain - 0.0256) < 0.0001, 'Unmute: GainNode ripristinato al gain target 0.0256');

  // =================================================================
  // VERIFICA 5: Preservazione del volume al caricamento di una nuova traccia
  // =================================================================
  console.log('\n[TEST 5] Caricamento nuova traccia: preservazione volume post-load()');
  await driver.load('D:/Music/NuovaTraccia.mp3', 200);
  assert(mockAudioElement.volume === 1.0, 'Nuova traccia: HTMLAudioElement.volume rimane a 1.0 post-load()');
  assert(Math.abs(rampTargetGain - 0.0256) < 0.0001, 'Nuova traccia: GainNode preservato a 0.0256 post-load()');

  // Cambio traccia con player in muto
  driver.setVolume(0);
  assert(mockAudioElement.volume === 0, 'Pre-load muto: volume azzerato');
  await driver.load('D:/Music/TracciaMuta.mp3', 180);
  assert(mockAudioElement.volume === 0, 'Nuova traccia in stato muto: volume resta 0 post-load()');
  assert(Math.abs(rampTargetGain - 0) < 0.0001, 'Nuova traccia in stato muto: GainNode resta a 0 post-load()');

  // Ripristino post cambio traccia
  driver.setVolume(40);
  assert(mockAudioElement.volume === 1.0, 'Ripristino post-load: HTMLAudioElement.volume torna a 1.0');
  assert(Math.abs(rampTargetGain - 0.0256) < 0.0001, 'Ripristino post-load: GainNode torna a 0.0256');

  // =================================================================
  // VERIFICA 6: Curva di guadagno cubica su punti campionati (10%, 25%, 40%, 50%, 75%, 100%)
  // =================================================================
  console.log('\n[TEST 6] Verifica fedeltà curva cubica (gain = (slider/100)^3 * 0.40)');
  const testPoints = [
    { slider: 10, expectedGain: 0.0004 },       // (0.10)^3 * 0.40
    { slider: 25, expectedGain: 0.00625 },      // (0.25)^3 * 0.40
    { slider: 40, expectedGain: 0.0256 },       // (0.40)^3 * 0.40
    { slider: 50, expectedGain: 0.05 },         // (0.50)^3 * 0.40
    { slider: 75, expectedGain: 0.16875 },      // (0.75)^3 * 0.40
    { slider: 100, expectedGain: 0.40 },        // (1.00)^3 * 0.40 (MAX_GAIN)
  ];

  for (const pt of testPoints) {
    driver.setVolume(pt.slider);
    assert(
      Math.abs(rampTargetGain - pt.expectedGain) < 0.00001,
      `Slider ${pt.slider}%: GainNode gain = ${pt.expectedGain} (calcolato: ${rampTargetGain.toFixed(6)})`
    );
    assert(
      mockAudioElement.volume === 1.0,
      `Slider ${pt.slider}%: HTMLAudioElement.volume rimane unitario (1.0)`
    );
  }

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`  RISULTATO TEST VOLUME: ${passedTests}/${totalTests} superati con successo!`);
  console.log('══════════════════════════════════════════════════════════════════\n');

  if (passedTests !== totalTests) {
    console.error(`✖ FALLITO: ${totalTests - passedTests} asserzioni non superate.`);
    process.exit(1);
  }
}

testWebAudioVolume().catch((err) => {
  console.error('Fatal error during testWebAudioVolume:', err);
  process.exit(1);
});
