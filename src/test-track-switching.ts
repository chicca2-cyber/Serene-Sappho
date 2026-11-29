import { WaveformService, getFallbackWaveform } from './utils/waveformService.js';
import { Track } from './types.js';

async function testTrackSwitching() {
  console.log('\n--- VERIFICA FLUSSO CAMBIO BRANO E SINCRONIZZAZIONE METADATA ---');

  const trackA: Track = {
    id: 'trk-01',
    title: 'Resonance',
    artist: 'HOME',
    album: 'Odyssey',
    duration: 0, // Inizialmente 0 per testare loadedmetadata
    filePath: 'D:/Music/Resonance.mp3',
  };

  const trackB: Track = {
    id: 'trk-02',
    title: 'Sunset',
    artist: 'The Midnight',
    album: 'Endless Summer',
    duration: 326,
    filePath: 'D:/Music/Sunset.mp3',
  };

  // Setup Mock WebAudio and Fetch
  const mockAudioDataA = new Float32Array(8000 * 2);
  for (let i = 0; i < mockAudioDataA.length; i++) {
    mockAudioDataA[i] = Math.sin(i * 0.05) * (0.1 + 0.9 * Math.sin(i / 1500));
  }
  const mockAudioDataB = new Float32Array(8000 * 3);
  for (let i = 0; i < mockAudioDataB.length; i++) {
    mockAudioDataB[i] = Math.sin(i * 0.2) * (0.05 + 0.4 * Math.cos(i / 800));
  }

  (globalThis as any).window = {
    OfflineAudioContext: class {
      decodeAudioData(buf: ArrayBuffer) {
        const isB = buf.byteLength === 3000;
        return Promise.resolve({
          length: isB ? 8000 * 3 : 8000 * 2,
          numberOfChannels: 1,
          getChannelData: () => (isB ? mockAudioDataB : mockAudioDataA),
        });
      }
    },
  };

  (globalThis as any).fetch = async (url: string, opts?: any) => {
    if (opts?.method === 'HEAD') {
      return {
        ok: true,
        headers: {
          get: (header: string) => (header === 'content-length' ? '2000' : null),
        },
      };
    }
    const isB = url.includes('Sunset');
    return {
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(isB ? 3000 : 2000),
    };
  };

  // 1. Componente simula avvio traccia A con durata 0
  console.log('\n[PASSAGGIO 1] Componente richiede waveform per traccia A (durata iniziale = 0):');
  console.debug('[WaveformComponent] Richiesta waveform per:', trackA.id, trackA.title, trackA.duration);
  const initialBarsA = await WaveformService.getWaveformForTrack(trackA, 0);
  console.log('✔ Fallback restituito in attesa di metadata. Barre:', initialBarsA.slice(0, 5));

  // 2. Evento loadedmetadata intercettato (durata rilevata: 212s)
  console.log('\n[PASSAGGIO 2] Evento webaudio:loadedmetadata ricevuto per traccia A (212s):');
  trackA.duration = 212;
  const dynamicBarsA = await WaveformService.getWaveformForTrack(trackA, 212);
  console.log('✔ Barre dinamiche calcolate per Traccia A:', dynamicBarsA.slice(0, 5));

  // 3. Cambio brano su traccia B
  console.log('\n[PASSAGGIO 3] Cambio brano su Traccia B (Sunset):');
  console.debug('[WaveformComponent] Richiesta waveform per:', trackB.id, trackB.title, trackB.duration);
  const dynamicBarsB = await WaveformService.getWaveformForTrack(trackB);
  console.log('✔ Barre dinamiche calcolate per Traccia B:', dynamicBarsB.slice(0, 5));

  // 4. Ritorno su Traccia A (Verifica LRU Cache)
  console.log('\n[PASSAGGIO 4] Ritorno su Traccia A (HOME - Resonance):');
  console.debug('[WaveformComponent] Richiesta waveform per:', trackA.id, trackA.title, trackA.duration);
  const cachedBarsA = await WaveformService.getWaveformForTrack(trackA, 212);
  console.log('✔ Barre recuperate da Cache LRU:', cachedBarsA.slice(0, 5));

  const areDistinct = JSON.stringify(dynamicBarsA) !== JSON.stringify(dynamicBarsB);
  console.log('\n✔ Le due tracce hanno forme d onda distinte?', areDistinct);
  if (!areDistinct) {
    console.error('✖ FAIL: Le due tracce non hanno forme d\'onda distinte!');
    process.exit(1);
  }

  const cacheMatches = JSON.stringify(dynamicBarsA) === JSON.stringify(cachedBarsA);
  console.log('✔ Match perfetto cache per Traccia A?', cacheMatches);
  if (!cacheMatches) {
    console.error('✖ FAIL: La cache LRU non ha restituito la waveform attesa per la traccia A!');
    process.exit(1);
  }
}

testTrackSwitching().catch((err) => {
  console.error('Fatal error during testTrackSwitching:', err);
  process.exit(1);
});
