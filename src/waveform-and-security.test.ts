import { WaveformService, getFallbackWaveform } from './utils/waveformService.js';
import { Track } from './types.js';
import { isPathInside } from '../electron/mediaProtocol.js';

async function runTestSuite() {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST DI VALIDAZIONE SICUREZZA (FASE 1) & WAVEFORM (FASE 2)');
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

  // =================================================================
  // TEST CASE 1: File Audio Valido (Calcolo RMS, 64 barre, 6-32px, scala 0.75)
  // =================================================================
  console.log('[TEST 1] File Audio Valido - Calcolo RMS e Normalizzazione 95° Percentile:');
  {
    // Simula mock OfflineAudioContext & decodeAudioData
    const sampleRate = 8000;
    const totalSamples = 8000 * 5; // 5 secondi di audio
    const mockAudioData = new Float32Array(totalSamples);
    // Crea onda sinusoidale con inviluppo variabile
    for (let i = 0; i < totalSamples; i++) {
      mockAudioData[i] = Math.sin((i / sampleRate) * 2 * Math.PI * 440) * (0.2 + 0.8 * Math.sin(i / 1000));
    }

    const mockBuffer = {
      length: totalSamples,
      numberOfChannels: 2,
      getChannelData: (_c: number) => mockAudioData,
    };

    (globalThis as any).window = {
      OfflineAudioContext: class {
        decodeAudioData(_buf: ArrayBuffer) {
          return Promise.resolve(mockBuffer);
        }
      },
    };

    (globalThis as any).fetch = async (url: string, opts?: any) => {
      if (opts?.method === 'HEAD') {
        return {
          ok: true,
          headers: new Map([['content-length', '500000']]),
        };
      }
      return {
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(500000),
      };
    };

    const validTrack: Track = {
      id: 'valid-01',
      title: 'Valid Track',
      artist: 'Test Artist',
      album: 'Test Album',
      duration: 5,
      filePath: 'D:/Music/valid_song.mp3',
      fileSize: 500000,
    };

    const waveform = await WaveformService.getWaveformForTrack(validTrack);
    assert(Array.isArray(waveform), 'Waveform è un array');
    assert(waveform.length === 64, 'La waveform contiene esattamente 64 barre');
    assert(waveform.every((h) => h >= 6 && h <= 32), 'Ogni barra è compresa nell intervallo 6-32px');
    const hasVariance = Math.max(...waveform) > Math.min(...waveform);
    assert(hasVariance, 'La waveform presenta dinamica reale (altezze diverse in base all RMS)');
  }

  // =================================================================
  // TEST CASE 2: File Silenzioso (Zero Division Protection & 6px Flat)
  // =================================================================
  console.log('\n[TEST 2] File Silenzioso - Gestione Silenzio e Protezione Divisione per Zero:');
  {
    const totalSamples = 8000 * 3;
    const silentData = new Float32Array(totalSamples); // Tutto zero
    const mockSilentBuffer = {
      length: totalSamples,
      numberOfChannels: 1,
      getChannelData: (_c: number) => silentData,
    };

    (globalThis as any).window.OfflineAudioContext = class {
      decodeAudioData(_buf: ArrayBuffer) {
        return Promise.resolve(mockSilentBuffer);
      }
    };

    const silentTrack: Track = {
      id: 'silent-01',
      title: 'Silent Track',
      artist: 'Test Artist',
      album: 'Test Album',
      duration: 3,
      filePath: 'D:/Music/silent_song.mp3',
      fileSize: 10000,
    };

    const waveform = await WaveformService.getWaveformForTrack(silentTrack);
    assert(waveform.length === 64, 'Restituite 64 barre per file silenzioso');
    assert(waveform.every((h) => h === 6), 'Tutte le 64 barre hanno altezza minima 6px (silenzio totale senza divisione per zero)');
  }

  // =================================================================
  // TEST CASE 3: File Cortissimo (< 64 campioni)
  // =================================================================
  console.log('\n[TEST 3] File Cortissimo - Gestione Campioni Minori di 64:');
  {
    const shortBuffer = {
      length: 30, // Meno di 64 campioni
      numberOfChannels: 1,
      getChannelData: (_c: number) => new Float32Array(30),
    };

    (globalThis as any).window.OfflineAudioContext = class {
      decodeAudioData(_buf: ArrayBuffer) {
        return Promise.resolve(shortBuffer);
      }
    };

    const shortTrack: Track = {
      id: 'short-01',
      title: 'Short Track',
      artist: 'Test Artist',
      album: 'Test Album',
      duration: 0.1,
      filePath: 'D:/Music/short.wav',
      fileSize: 500,
    };

    const waveform = await WaveformService.getWaveformForTrack(shortTrack);
    const expectedFallback = getFallbackWaveform();
    assert(waveform.length === 64, 'Restituite 64 barre per file cortissimo');
    assert(JSON.stringify(waveform) === JSON.stringify(expectedFallback), 'Usa il profilo base elegante senza crash');
  }

  // =================================================================
  // TEST CASE 4: File Molto Lungo (> 20 Minuti) o Dimensione > 100 MB
  // =================================================================
  console.log('\n[TEST 4] File Molto Lungo (> 20 Minuti) & File > 100MB:');
  {
    let fetchCalled = false;
    (globalThis as any).fetch = async () => {
      fetchCalled = true;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(10) };
    };

    const longTrack: Track = {
      id: 'long-01',
      title: 'Podcast 1 Hour',
      artist: 'Host',
      album: 'Podcast',
      duration: 3600, // 60 minuti (> 20 min)
      filePath: 'D:/Music/long_podcast.mp3',
      fileSize: 50000000,
    };

    const waveform = await WaveformService.getWaveformForTrack(longTrack);
    const expectedFallback = getFallbackWaveform();
    assert(!fetchCalled, 'Decodifica saltata immediatamente: nessuna richiesta di fetch effettuata');
    assert(JSON.stringify(waveform) === JSON.stringify(expectedFallback), 'Ritorna profilo base sintetico elegante per file > 20 min');

    // Test limite dimensione file (100MB)
    fetchCalled = false;
    (globalThis as any).fetch = async (_url: string, opts?: any) => {
      fetchCalled = true;
      if (opts?.method === 'HEAD') {
        return {
          ok: true,
          headers: new Map([['content-length', (150 * 1024 * 1024).toString()]]), // 150 MB
        };
      }
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(150 * 1024 * 1024) };
    };

    const heavyTrack: Track = {
      id: 'heavy-01',
      title: 'Heavy Track',
      artist: 'Heavy Artist',
      album: 'Heavy Album',
      duration: 300, // 5 min ma file enorme
      filePath: 'D:/Music/heavy_file.wav',
      fileSize: 150 * 1024 * 1024,
    };

    const heavyWaveform = await WaveformService.getWaveformForTrack(heavyTrack);
    assert(JSON.stringify(heavyWaveform) === JSON.stringify(expectedFallback), 'File > 100MB bloccato preventivamente e servito con profilo base');
  }

  // =================================================================
  // TEST CASE 5: File Corrotto o Formato Non Supportato
  // =================================================================
  console.log('\n[TEST 5] File Corrotto / Errore di Decodifica:');
  {
    (globalThis as any).fetch = async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(2048),
    });

    (globalThis as any).window.OfflineAudioContext = class {
      decodeAudioData(_buf: ArrayBuffer) {
        return Promise.reject(new Error('Corrupted bitstream: demux failed'));
      }
    };

    const corruptTrack: Track = {
      id: 'corrupt-01',
      title: 'Corrupt Track',
      artist: 'Broken',
      album: 'Broken',
      duration: 120,
      filePath: 'D:/Music/corrupted.mp3',
      fileSize: 2048,
    };

    const waveform = await WaveformService.getWaveformForTrack(corruptTrack);
    const expectedFallback = getFallbackWaveform();
    assert(waveform.length === 64, 'Restituite 64 barre senza propagare eccezioni');
    assert(JSON.stringify(waveform) === JSON.stringify(expectedFallback), 'Fallback sicuro su profilo base senza stack trace');
  }

  // =================================================================
  // TEST CASE 6: Confinamento di Sicurezza Path (media://)
  // =================================================================
  console.log('\n[TEST 6] Confinamento Sicurezza media:// (Path Traversal & Windows Case Insensitivity):');
  {
    const libRoot = 'D:\\Musica\\Libreria';
    
    // Percorsi interni leciti (firma corretta: isPathInside(parentDir, targetPath))
    assert(isPathInside(libRoot, 'D:\\Musica\\Libreria\\song.mp3'), 'Accetta file all interno della libreria');
    assert(isPathInside(libRoot.toUpperCase(), 'D:\\musica\\libreria\\SUBFOLDER\\song.mp3'.toUpperCase()), 'Supporta normalizzazione case su Windows');
    
    // Path traversal vietati
    assert(!isPathInside(libRoot, 'D:\\Musica\\Libreria\\..\\segreto.txt'), 'Blocca traversal con "..\\segreto.txt"');
    assert(!isPathInside(libRoot, 'D:\\Windows\\System32\\cmd.exe'), 'Blocca accessi a directory di sistema');
    assert(!isPathInside(libRoot, 'C:\\Users\\Admin\\password.txt'), 'Blocca accessi a drive diversi');
  }

  // =================================================================
  // TEST CASE 7: Regressione Cache Fallback, Retry, Deduplicazione In-Flight e Cache Hit
  // =================================================================
  console.log('\n[TEST 7] Regressione Step 1B.5 (ArrayBuffer Vuoto, Retry, Deduplicazione, Cache Hit):');
  {
    const prevFetch = (globalThis as any).fetch;
    const prevWindow = (globalThis as any).window;
    const expectedFallback = getFallbackWaveform();

    const sampleRate = 8000;
    const totalSamples = 8000 * 4;
    const dynamicAudioData = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) {
      dynamicAudioData[i] = Math.sin((i / sampleRate) * 2 * Math.PI * 330) * (0.25 + 0.75 * Math.cos(i / 800));
    }
    const validMockBuffer = {
      length: totalSamples,
      numberOfChannels: 2,
      getChannelData: (_c: number) => dynamicAudioData,
    };

    // -----------------------------------------------------------------
    // TEST 7A — ArrayBuffer vuoto (byteLength === 0)
    // -----------------------------------------------------------------
    try {
      let decodeCalled7A = false;
      (globalThis as any).window = {
        OfflineAudioContext: class {
          decodeAudioData(_buf: ArrayBuffer) {
            decodeCalled7A = true;
            return Promise.resolve(validMockBuffer);
          }
        },
      };
      (globalThis as any).fetch = async (_url: string, opts?: any) => {
        if (opts?.method === 'HEAD') {
          return { ok: true, headers: new Map([['content-length', '0']]) };
        }
        return {
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      };

      const emptyBufferTrack: Track = {
        id: 'empty-buf-01',
        title: 'Empty Buffer Track',
        artist: 'Test Artist',
        album: 'Test Album',
        duration: 60,
        filePath: 'D:/Music/empty_buffer_7a.mp3',
      };

      const res7A = await WaveformService.getWaveformForTrack(emptyBufferTrack);
      assert(
        res7A.length === 64 && JSON.stringify(res7A) === JSON.stringify(expectedFallback),
        '[7A] Restituito fallback a 64 barre per ArrayBuffer(0)'
      );
      assert(!decodeCalled7A, '[7A] decodeAudioData non invocato quando arrayBuffer.byteLength === 0');
      assert(emptyBufferTrack.waveform === undefined, '[7A] track.waveform resta non valorizzato su ArrayBuffer vuoto');
    } finally {
      (globalThis as any).fetch = prevFetch;
      (globalThis as any).window = prevWindow;
    }

    // -----------------------------------------------------------------
    // TEST 7B — Retry dopo errore di decodifica (fallback non cachato)
    // -----------------------------------------------------------------
    try {
      let headCount7B = 0;
      let getCount7B = 0;
      let decodeCount7B = 0;
      let shouldFailDecode7B = true;

      (globalThis as any).fetch = async (_url: string, opts?: any) => {
        if (opts?.method === 'HEAD') {
          headCount7B++;
          return { ok: true, headers: new Map([['content-length', '120000']]) };
        }
        getCount7B++;
        return {
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(120000),
        };
      };

      (globalThis as any).window = {
        OfflineAudioContext: class {
          decodeAudioData(_buf: ArrayBuffer) {
            decodeCount7B++;
            if (shouldFailDecode7B) {
              return Promise.reject(new Error('Transient decode error'));
            }
            return Promise.resolve(validMockBuffer);
          }
        },
      };

      const retryTrack: Track = {
        id: 'retry-01',
        title: 'Retry Track',
        artist: 'Test Artist',
        album: 'Test Album',
        duration: 140,
        filePath: 'D:/Music/retry_decode_7b.mp3',
      };

      const firstAttempt = await WaveformService.getWaveformForTrack(retryTrack);
      assert(
        firstAttempt.length === 64 && JSON.stringify(firstAttempt) === JSON.stringify(expectedFallback),
        '[7B] Prima chiamata fallita restituisce fallback a 64 barre'
      );
      assert(retryTrack.waveform === undefined, '[7B] Dopo il fallimento track.waveform non è valorizzato');
      assert(
        getCount7B === 1 && decodeCount7B === 1 && headCount7B === 1,
        '[7B] Contatori dopo 1° tentativo: 1 HEAD, 1 GET, 1 decode'
      );

      shouldFailDecode7B = false;
      const secondAttempt = await WaveformService.getWaveformForTrack(retryTrack);
      const hasVariance7B = Math.max(...secondAttempt) > Math.min(...secondAttempt);
      assert(
        getCount7B === 2 && decodeCount7B === 2 && headCount7B === 2,
        '[7B] Seconda chiamata sullo stesso path riesegue GET e decode (fallback non rimasto in cache)'
      );
      assert(
        secondAttempt.length === 64 &&
          hasVariance7B &&
          JSON.stringify(secondAttempt) !== JSON.stringify(expectedFallback),
        '[7B] Seconda chiamata restituisce una waveform RMS dinamica valida'
      );
      assert(
        Array.isArray(retryTrack.waveform) &&
          JSON.stringify(retryTrack.waveform) === JSON.stringify(secondAttempt),
        '[7B] track.waveform popolato dopo il retry riuscito'
      );
    } finally {
      (globalThis as any).fetch = prevFetch;
      (globalThis as any).window = prevWindow;
    }

    // -----------------------------------------------------------------
    // TEST 7C — Deduplicazione concorrente (durate 212 e 212.04898)
    // -----------------------------------------------------------------
    let markDecodeStarted7C: (() => void) | undefined;
    let releaseDecode7C: (() => void) | undefined;
    try {
      let headCount7C = 0;
      let getCount7C = 0;
      let decodeCount7C = 0;
      const decodeStarted7C = new Promise<void>((resolve) => {
        markDecodeStarted7C = resolve;
      });
      const decodeGate7C = new Promise<void>((resolve) => {
        releaseDecode7C = resolve;
      });

      (globalThis as any).fetch = async (_url: string, opts?: any) => {
        if (opts?.method === 'HEAD') {
          headCount7C++;
          return { ok: true, headers: new Map([['content-length', '240000']]) };
        }
        getCount7C++;
        return {
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(240000),
        };
      };

      (globalThis as any).window = {
        OfflineAudioContext: class {
          async decodeAudioData(_buf: ArrayBuffer) {
            decodeCount7C++;
            markDecodeStarted7C?.();
            await decodeGate7C;
            return validMockBuffer;
          }
        },
      };

      const trackA: Track = {
        id: 'conc-a',
        title: 'Concurrent Track A',
        artist: 'Test Artist',
        album: 'Test Album',
        duration: 212,
        filePath: 'D:/Music/concurrent_dedup_7c.mp3',
      };

      const trackB: Track = {
        id: 'conc-b',
        title: 'Concurrent Track B',
        artist: 'Test Artist',
        album: 'Test Album',
        duration: 212.04898,
        filePath: 'D:/Music/concurrent_dedup_7c.mp3',
      };

      const promiseA = WaveformService.getWaveformForTrack(trackA, 212);
      await decodeStarted7C;

      const promiseB = WaveformService.getWaveformForTrack(trackB, 212.04898);
      releaseDecode7C?.();

      const [resA, resB] = await Promise.all([promiseA, promiseB]);
      assert(
        getCount7C === 1 && decodeCount7C === 1 && headCount7C === 1,
        '[7C] Richieste concorrenti con durate 212 e 212.04898 eseguono 1 sola GET e 1 sola decodifica'
      );
      assert(
        resA.length === 64 &&
          JSON.stringify(resA) !== JSON.stringify(expectedFallback) &&
          JSON.stringify(resA) === JSON.stringify(resB),
        '[7C] Entrambi i chiamanti concorrenti ricevono la stessa waveform RMS valida'
      );
      assert(
        Array.isArray(trackA.waveform) &&
          Array.isArray(trackB.waveform) &&
          JSON.stringify(trackA.waveform) === JSON.stringify(resA) &&
          JSON.stringify(trackB.waveform) === JSON.stringify(resB),
        '[7C] Sia trackA.waveform sia trackB.waveform vengono valorizzati sulla rispettiva istanza Track'
      );
    } finally {
      markDecodeStarted7C?.();
      releaseDecode7C?.();
      (globalThis as any).fetch = prevFetch;
      (globalThis as any).window = prevWindow;
    }

    // -----------------------------------------------------------------
    // TEST 7D — Cache hit su una nuova istanza Track (percorso dedicato)
    // -----------------------------------------------------------------
    try {
      let headCount7D = 0;
      let getCount7D = 0;
      let decodeCount7D = 0;

      (globalThis as any).fetch = async (_url: string, opts?: any) => {
        if (opts?.method === 'HEAD') {
          headCount7D++;
          return { ok: true, headers: new Map([['content-length', '180000']]) };
        }
        getCount7D++;
        return {
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(180000),
        };
      };

      (globalThis as any).window = {
        OfflineAudioContext: class {
          decodeAudioData(_buf: ArrayBuffer) {
            decodeCount7D++;
            return Promise.resolve(validMockBuffer);
          }
        },
      };

      const dedicatedPath7D = 'D:/Music/cache_hit_dedicated_7d.mp3';
      const initialTrack7D: Track = {
        id: 'cache-init-01',
        title: 'Cache Initial Track',
        artist: 'Test Artist',
        album: 'Test Album',
        duration: 195,
        filePath: dedicatedPath7D,
      };

      const computed7D = await WaveformService.getWaveformForTrack(initialTrack7D);
      assert(
        getCount7D === 1 && decodeCount7D === 1,
        '[7D] Calcolo iniziale eseguito correttamente per popolare la cache'
      );

      // Reset dei contatori e creazione di un terzo oggetto Track senza waveform sullo stesso filePath
      headCount7D = 0;
      getCount7D = 0;
      decodeCount7D = 0;

      const trackC: Track = {
        id: 'cache-hit-c',
        title: 'Cache Hit Track C',
        artist: 'Test Artist',
        album: 'Test Album',
        duration: 195.4,
        filePath: dedicatedPath7D,
      };

      const cached7D = await WaveformService.getWaveformForTrack(trackC);
      assert(
        headCount7D === 0 && getCount7D === 0 && decodeCount7D === 0,
        '[7D] Cache hit recuperato senza alcuna nuova richiesta di rete o decodifica'
      );
      assert(
        JSON.stringify(cached7D) === JSON.stringify(computed7D),
        '[7D] Il risultato restituito dal cache hit corrisponde alla waveform RMS calcolata'
      );
      assert(
        Array.isArray(trackC.waveform) &&
          JSON.stringify(trackC.waveform) === JSON.stringify(computed7D),
        '[7D] trackC.waveform viene valorizzato sulla nuova istanza Track in caso di cache hit'
      );
    } finally {
      (globalThis as any).fetch = prevFetch;
      (globalThis as any).window = prevWindow;
    }
  }

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`  RISULTATO TEST: ${passedTests}/${totalTests} superati con successo!`);
  console.log('══════════════════════════════════════════════════════════════════\n');

  if (passedTests !== totalTests) {
    console.error(`✖ FALLITO: ${totalTests - passedTests} asserzioni non superate.`);
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal error during runTestSuite:', err);
  process.exit(1);
});
