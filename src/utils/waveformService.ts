import { Track } from '../types.js';

/**
 * Cache LRU in-memory per memorizzare le waveform calcolate (max 200 brani).
 */
class LRUCache<K, V> {
  private max: number;
  private cache: Map<K, V>;

  constructor(max: number = 200) {
    this.max = max;
    this.cache = new Map();
  }

  get(key: K): V | undefined {
    const val = this.cache.get(key);
    if (val !== undefined) {
      this.cache.delete(key);
      this.cache.set(key, val);
    }
    return val;
  }

  set(key: K, val: V): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.max) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, val);
  }
}

const DEFAULT_BAR_COUNT = 64;
const MASTER_BAR_COUNT = 256;

const waveformCache = new LRUCache<string, number[]>(200);
const masterWaveformCache = new LRUCache<string, number[]>(200);

/**
 * Profilo base elegante sintetico di fallback (default 64 barre, 6-32px).
 * Utilizzato per brani lunghi (>20 min), file enormi (>100MB), errori di decodifica o file corrotti.
 */
export function getFallbackWaveform(reason?: string, barCount: number = DEFAULT_BAR_COUNT): number[] {
  console.debug('[WaveformService.getFallbackWaveform] Invocazione profilo base. Motivo:', reason || 'profilo iniziale/default');
  const safeCount = Math.max(1, Math.floor(Number.isFinite(barCount) ? barCount : DEFAULT_BAR_COUNT));
  return Array.from({ length: safeCount }, (_, i) => {
    const pos = safeCount === DEFAULT_BAR_COUNT ? i : (safeCount > 1 ? (i / (safeCount - 1)) * 63 : 0);
    const v = Math.sin(pos * 0.28) * 8 + Math.cos(pos * 0.65) * 6 + Math.sin(pos * 1.3) * 3 + 16;
    return Math.max(6, Math.min(32, Math.round(v)));
  });
}

/**
 * Ricampiona in modo puro un array waveform sorgente sul numero di barre target.
 * Usa aggregazione RMS in downsampling e interpolazione lineare in upsampling.
 */
export function resampleWaveform(source: number[], targetCount: number): number[] {
  const safeTarget = Math.max(1, Math.floor(Number.isFinite(targetCount) ? targetCount : DEFAULT_BAR_COUNT));
  if (!Array.isArray(source) || source.length === 0) {
    return getFallbackWaveform('sorgente vuota', safeTarget);
  }
  if (source.length === safeTarget) {
    return source.slice();
  }

  const out = new Array<number>(safeTarget);
  if (source.length > safeTarget) {
    const ratio = source.length / safeTarget;
    for (let b = 0; b < safeTarget; b++) {
      const start = Math.floor(b * ratio);
      const end = Math.min(source.length, Math.max(start + 1, Math.floor((b + 1) * ratio)));
      let sumSquares = 0;
      for (let i = start; i < end; i++) {
        const val = Number.isFinite(source[i]) ? source[i] : 6;
        sumSquares += val * val;
      }
      const rms = Math.sqrt(sumSquares / (end - start));
      out[b] = Math.max(6, Math.min(32, Math.round(rms)));
    }
    return out;
  }

  if (source.length === 1) {
    const val = Math.max(6, Math.min(32, Math.round(Number.isFinite(source[0]) ? source[0] : 6)));
    return out.fill(val);
  }

  const maxIdx = source.length - 1;
  for (let i = 0; i < safeTarget; i++) {
    const pos = (i / (safeTarget - 1)) * maxIdx;
    const low = Math.floor(pos);
    const high = Math.min(maxIdx, Math.ceil(pos));
    const frac = pos - low;
    const vLow = Number.isFinite(source[low]) ? source[low] : 6;
    const vHigh = Number.isFinite(source[high]) ? source[high] : 6;
    const interp = vLow + (vHigh - vLow) * frac;
    out[i] = Math.max(6, Math.min(32, Math.round(interp)));
  }
  return out;
}

interface WaveformResult {
  master: number[];
  waveform: number[];
  isValid: boolean;
}

/**
 * Servizio per l'estrazione sicura e sandboxed della waveform RMS stile SoundCloud.
 */
export class WaveformService {
  private static readonly MAX_DURATION_SECONDS = 20 * 60; // Max 20 minuti
  private static readonly MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // Max 100 MB
  private static readonly inFlightRequests = new Map<string, Promise<WaveformResult>>();

  private static getCacheKey(filePath: string): string {
    return filePath.trim();
  }

  /**
   * Genera o recupera dalla cache la forma d'onda a 64 barre RMS per una traccia.
   */
  public static async getWaveformForTrack(track: Track, overrideDuration?: number): Promise<number[]> {
    console.debug('[WaveformService.getWaveformForTrack] Inizio elaborazione con parametri:', {
      trackId: track?.id,
      title: track?.title,
      trackDuration: track?.duration,
      overrideDuration,
      filePath: track?.filePath,
    });

    if (!track || !track.filePath) {
      console.debug('[WaveformService] Fallback restituito: track non definita o filePath mancante', { track });
      return getFallbackWaveform('track non definita o filePath mancante', DEFAULT_BAR_COUNT);
    }

    // 1. Durata obbligatoria: legge da override (es. loadedmetadata) o da track.duration
    const duration = (typeof overrideDuration === 'number' && overrideDuration > 0)
      ? overrideDuration
      : track.duration;

    if (typeof duration !== 'number' || duration <= 0) {
      console.debug('[WaveformService] Fallback restituito: durata non valida o 0 (in attesa di loadedmetadata)', {
        duration,
        trackId: track.id,
      });
      return getFallbackWaveform('durata non valida o 0', DEFAULT_BAR_COUNT);
    }

    if (duration > this.MAX_DURATION_SECONDS) {
      console.debug('[WaveformService] Fallback restituito: durata supera 20 minuti', {
        duration,
        maxAllowed: this.MAX_DURATION_SECONDS,
      });
      return getFallbackWaveform('durata supera 20 minuti', DEFAULT_BAR_COUNT);
    }

    // 2. Controllo Cache LRU in memoria (chiave indipendente dalla durata)
    const cacheKey = this.getCacheKey(track.filePath);
    const cached = waveformCache.get(cacheKey);
    if (Array.isArray(cached) && cached.length === DEFAULT_BAR_COUNT) {
      console.debug('[WaveformService] Waveform recuperata con successo dalla cache LRU per:', cacheKey);
      track.waveform = cached;
      return cached;
    }

    // Se la traccia possiede già la waveform salvata nei dati della libreria
    if (Array.isArray(track.waveform) && track.waveform.length === DEFAULT_BAR_COUNT) {
      console.debug('[WaveformService] Waveform già presente su track.waveform per:', track.id);
      waveformCache.set(cacheKey, track.waveform);
      return track.waveform;
    }

    // Deduplicazione richieste concorrenti in-flight per lo stesso file
    let jobPromise = this.inFlightRequests.get(cacheKey);
    if (jobPromise) {
      console.debug('[WaveformService] Richiesta in-flight condivisa per:', cacheKey);
    } else {
      jobPromise = this.computeWaveform(track, cacheKey).finally(() => {
        if (this.inFlightRequests.get(cacheKey) === jobPromise) {
          this.inFlightRequests.delete(cacheKey);
        }
      });
      this.inFlightRequests.set(cacheKey, jobPromise);
    }

    const { waveform, isValid } = await jobPromise;
    if (isValid) {
      track.waveform = waveform;
    }
    return waveform;
  }

  /**
   * Genera o recupera dalla cache il profilo master ad alta risoluzione (256 bin RMS) per una traccia.
   */
  public static async getMasterWaveformForTrack(track: Track, overrideDuration?: number): Promise<number[]> {
    if (!track || !track.filePath) {
      return getFallbackWaveform('track non definita o filePath mancante', MASTER_BAR_COUNT);
    }

    const duration = (typeof overrideDuration === 'number' && overrideDuration > 0)
      ? overrideDuration
      : track.duration;

    if (typeof duration !== 'number' || duration <= 0) {
      return getFallbackWaveform('durata non valida o 0', MASTER_BAR_COUNT);
    }

    if (duration > this.MAX_DURATION_SECONDS) {
      return getFallbackWaveform('durata supera 20 minuti', MASTER_BAR_COUNT);
    }

    const cacheKey = this.getCacheKey(track.filePath);
    const cachedMaster = masterWaveformCache.get(cacheKey);
    if (Array.isArray(cachedMaster) && cachedMaster.length > 0) {
      if (!Array.isArray(track.waveform) || track.waveform.length !== DEFAULT_BAR_COUNT) {
        const cached64 = waveformCache.get(cacheKey);
        track.waveform = (Array.isArray(cached64) && cached64.length === DEFAULT_BAR_COUNT)
          ? cached64
          : resampleWaveform(cachedMaster, DEFAULT_BAR_COUNT);
      }
      return cachedMaster;
    }

    let jobPromise = this.inFlightRequests.get(cacheKey);
    if (!jobPromise) {
      jobPromise = this.computeWaveform(track, cacheKey).finally(() => {
        if (this.inFlightRequests.get(cacheKey) === jobPromise) {
          this.inFlightRequests.delete(cacheKey);
        }
      });
      this.inFlightRequests.set(cacheKey, jobPromise);
    }

    const { master, waveform, isValid } = await jobPromise;
    if (isValid) {
      track.waveform = waveform;
      return master;
    }

    if (Array.isArray(track.waveform) && track.waveform.length === DEFAULT_BAR_COUNT) {
      return track.waveform;
    }
    return master;
  }

  private static createFallbackResult(reason: string): WaveformResult {
    return {
      master: getFallbackWaveform(reason, MASTER_BAR_COUNT),
      waveform: getFallbackWaveform(reason, DEFAULT_BAR_COUNT),
      isValid: false,
    };
  }

  private static async computeWaveform(track: Track, cacheKey: string): Promise<WaveformResult> {
    try {
      const mediaUrl = track.filePath.startsWith('media://') || track.filePath.startsWith('http')
        ? track.filePath
        : `media://local?path=${encodeURIComponent(track.filePath)}`;

      console.debug('[WaveformService] URL risorsa preparato:', mediaUrl);

      // 3. Verifica preventiva dimensione file (limite 100MB) tramite richiesta HEAD
      try {
        const headRes = await fetch(mediaUrl, { method: 'HEAD' });
        if (headRes && headRes.ok && headRes.headers && typeof headRes.headers.get === 'function') {
          const contentLengthStr = headRes.headers.get('content-length');
          if (contentLengthStr) {
            const contentLength = parseInt(contentLengthStr, 10);
            if (Number.isFinite(contentLength) && contentLength > this.MAX_FILE_SIZE_BYTES) {
              console.debug('[WaveformService] Fallback restituito: dimensione file > 100MB da HEAD', {
                contentLength,
                max: this.MAX_FILE_SIZE_BYTES,
              });
              return this.createFallbackResult('dimensione file > 100MB');
            }
          }
        }
      } catch (headErr) {
        console.debug('[WaveformService] Richiesta HEAD non disponibile, proseguo con fetch ordinario');
      }

      // 4. Download sicuro dei byte del file
      let response: Response;
      try {
        response = await fetch(mediaUrl);
      } catch (fetchErr) {
        console.debug('[WaveformService] Fallback restituito: fetch non avviato / errore di rete', fetchErr);
        return this.createFallbackResult('fetch non avviato');
      }

      if (!response.ok) {
        console.debug('[WaveformService] Fallback restituito: risposta HTTP non ok', {
          status: response.status,
          statusText: response.statusText,
        });
        return this.createFallbackResult(`risposta HTTP non ok (${response.status})`);
      }

      const arrayBuffer = await response.arrayBuffer();
      if (!arrayBuffer || arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > this.MAX_FILE_SIZE_BYTES) {
        console.debug('[WaveformService] Fallback restituito: arrayBuffer vuoto o supera 100MB', {
          byteLength: arrayBuffer?.byteLength,
        });
        return this.createFallbackResult('arrayBuffer vuoto o > 100MB');
      }

      // 5. Decodifica audio sandboxed con OfflineAudioContext a 8000 Hz
      const offlineCtx = new (window.OfflineAudioContext || (window as any).webkitOfflineAudioContext)(
        1,
        1,
        8000
      );

      let audioBuffer: AudioBuffer;
      try {
        audioBuffer = await offlineCtx.decodeAudioData(arrayBuffer);
      } catch (decodeErr: any) {
        console.debug('[WaveformService] Fallback restituito: errore decodifica audio (file corrotto o formato non supportato):', decodeErr?.message || 'decodifica fallita');
        return this.createFallbackResult('errore decodifica');
      }

      const totalSamples = audioBuffer.length;
      const numChannels = audioBuffer.numberOfChannels;

      // Gestione file cortissimi (< 64 campioni)
      if (totalSamples < DEFAULT_BAR_COUNT) {
        console.debug('[WaveformService] Fallback restituito: campioni totali minori di 64', { totalSamples });
        return this.createFallbackResult('campioni totali < 64');
      }

      // 6. Downmix manuale di tutti i canali a mono
      let monoData: Float32Array = new Float32Array(totalSamples);
      for (let c = 0; c < numChannels; c++) {
        const channelData = audioBuffer.getChannelData(c);
        for (let i = 0; i < totalSamples; i++) {
          monoData[i] += channelData[i] / numChannels;
        }
      }

      // 7. Calcolo RMS sul profilo master (256 bin se disponibili, altrimenti 64) con cessione del controllo al thread principale
      const masterCount = totalSamples >= MASTER_BAR_COUNT ? MASTER_BAR_COUNT : DEFAULT_BAR_COUNT;
      const blockSize = Math.floor(totalSamples / masterCount);
      if (blockSize <= 0) {
        console.debug('[WaveformService] Fallback restituito: blockSize <= 0', { blockSize });
        return this.createFallbackResult('blockSize <= 0');
      }

      const rawRms = new Float32Array(masterCount);

      for (let b = 0; b < masterCount; b++) {
        let sumSquares = 0;
        const start = b * blockSize;
        const end = Math.min(totalSamples, start + blockSize);
        const count = end - start;

        for (let i = start; i < end; i++) {
          const sample = monoData[i];
          sumSquares += sample * sample;
        }

        rawRms[b] = count > 0 ? Math.sqrt(sumSquares / count) : 0;

        // Cessione del controllo al main thread ogni 32 blocchi (await) per mantenere 60fps
        if (b % 32 === 31) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      // 8. Normalizzazione per brano basata sul 95° percentile
      const sortedRms = Array.from(rawRms).sort((a, b) => a - b);
      const p95Index = Math.min(masterCount - 1, Math.floor(masterCount * 0.95));
      const p95 = sortedRms[p95Index];

      const masterResult = new Array<number>(masterCount);

      // Gestione del silenzio totale (nessuna divisione per zero)
      if (!Number.isFinite(p95) || p95 <= 0.000001) {
        masterResult.fill(6); // Altezza minima per silenzio
        console.debug('[WaveformService] Brano con silenzio rilevato (p95 <= 0): assegnata altezza flat 6px');
      } else {
        for (let i = 0; i < masterCount; i++) {
          const normalized = Math.min(1, Math.max(0, rawRms[i] / p95));
          // Compressione esponenziale morbida ^0.75 stile SoundCloud
          const scaled = Math.pow(normalized, 0.75);
          // Mappatura lineare sull'intervallo 6-32px
          masterResult[i] = Math.max(6, Math.min(32, Math.round(6 + scaled * (32 - 6))));
        }
      }

      const waveform64 = masterCount === DEFAULT_BAR_COUNT
        ? masterResult.slice()
        : resampleWaveform(masterResult, DEFAULT_BAR_COUNT);

      // 9. De-referenziazione esplicita per liberare immediatamente la memoria (Garbage Collection)
      (audioBuffer as any) = null;
      (monoData as any) = null;

      // 10. Memorizzazione in Cache LRU (sia master 256 bin che profilo standard 64 barre)
      masterWaveformCache.set(cacheKey, masterResult);
      waveformCache.set(cacheKey, waveform64);
      track.waveform = waveform64;

      console.debug('[WaveformService] Generazione completata con successo! Master/64 barre calcolate per:', track.id, {
        masterBars: masterCount,
        p95,
        minBar: Math.min(...waveform64),
        maxBar: Math.max(...waveform64),
        campionePrimi5: waveform64.slice(0, 5),
      });

      return { master: masterResult, waveform: waveform64, isValid: true };
    } catch (unexpectedErr) {
      console.debug('[WaveformService] Fallback restituito: eccezione generale non gestita', unexpectedErr);
      return this.createFallbackResult('eccezione generale');
    }
  }
}
