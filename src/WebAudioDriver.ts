import { IAudioDriver } from './AudioController.js';

export interface IWebAudioInsert {
  readonly input: AudioNode;
  readonly output: AudioNode;
  dispose?: () => void;
}

export type WebAudioInsertFactory = (ctx: AudioContext) => IWebAudioInsert;

/**
 * Driver Audio ad alta fedeltà per ambienti Web, WebView ed Electron.
 * Incapsula l'oggetto nativo HTML5 Audio (`HTMLAudioElement`) integrato con
 * la Web Audio API (AudioContext + GainNode) senza compressori intermedi,
 * garantendo stabilità assoluta del volume, de-zippering a 50ms e assenza di derive.
 */
export class WebAudioDriver implements IAudioDriver {
  private audioElement: HTMLAudioElement | null = null;
  private audioContext: AudioContext | null = null;
  private mediaSourceNode: MediaElementAudioSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private insertFactory: WebAudioInsertFactory | null = null;
  private activeInsert: IWebAudioInsert | null = null;

  private currentVolumePercent: number = 80;
  private fallbackDuration: number = 0;
  private playToken: number = 0;
  private currentLoadToken: number = 0;
  private sessionCounter: number = 0;
  private currentSession: {
    readonly id: number;
    readonly token: number;
    readonly src: string;
    readonly url: string;
    readonly initialDuration: number;
    aborted: boolean;
    metadataLoaded: boolean;
    cleanup?: () => void;
  } | null = null;

  private endedCallback?: () => void;
  private timeUpdateCallback?: (time: number) => void;
  private errorCallback?: (err: Error, token?: number) => void;
  private loadedMetadataCallback?: (duration: number, token?: number) => void;

  // Tetto massimo di sicurezza assoluto (a slider = 100%): 40% del gain fisico
  private static readonly MAX_GAIN = 0.40;

  constructor(customElement?: HTMLAudioElement) {
    if (customElement || typeof window !== 'undefined' || typeof Audio !== 'undefined') {
      this.audioElement = customElement || (typeof Audio !== 'undefined' ? new Audio() : null as any);
      if (this.audioElement) {
        this.audioElement.crossOrigin = 'anonymous';
        this.attachListeners();
        this.initWebAudioGraph();
      }
    }
  }

  /**
   * Inizializza la catena audio Web Audio API:
   * MediaElementAudioSourceNode -> GainNode -> destination.
   *
   * NOTA DI ARCHITETTURA:
   * La catena è rigorosamente lineare e NON contiene DynamicsCompressorNode.
   * La presenza di un DynamicsCompressor con tempo di release compenserebbe
   * automaticamente i cali di volume (AGC/pumping) alzando il gain dopo 2-3 secondi.
   */
  private initWebAudioGraph(): void {
    if (!this.audioElement || typeof window === 'undefined') return;
    if (this.audioContext && this.gainNode && this.mediaSourceNode) return;

    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      if (!this.audioContext) {
        this.audioContext = new AudioCtx();
      }

      if (!this.gainNode) {
        this.gainNode = this.audioContext.createGain();
      }

      if (!this.mediaSourceNode) {
        this.mediaSourceNode = this.audioContext.createMediaElementSource(this.audioElement);
        this.wireSourceToGain();
        this.gainNode.connect(this.audioContext.destination);
      }

      // Applica immediatamente il volume iniziale configurato
      this.applyVolume(this.currentVolumePercent);
    } catch (e) {
      console.warn('[WebAudioDriver] Inizializzazione AudioContext WebAudio non riuscita (fallback su HTMLAudioElement):', e);
    }
  }

  private attachListeners(): void {
    if (!this.audioElement) return;

    this.audioElement.addEventListener('canplay', () => {
      if (this.currentSession?.aborted) return;
      console.log(`[WebAudioDriver] Event canplay: audio pronto, durata: ${this.audioElement?.duration}s`);
      if (this.timeUpdateCallback && this.audioElement) {
        this.timeUpdateCallback(this.audioElement.currentTime);
      }
    });

    this.audioElement.addEventListener('durationchange', () => {
      if (this.currentSession?.aborted) return;
      console.log(`[WebAudioDriver] Event durationchange: durata aggiornata ${this.audioElement?.duration}s`);
      if (this.timeUpdateCallback && this.audioElement) {
        this.timeUpdateCallback(this.audioElement.currentTime);
      }
    });

    this.audioElement.addEventListener('playing', () => {
      if (this.currentSession?.aborted) return;
      console.log('[WebAudioDriver] Event playing: audio in riproduzione effettiva.');
    });

    this.audioElement.addEventListener('ended', () => {
      if (this.currentSession?.aborted) return;
      console.log('[WebAudioDriver] Event ended: traccia completata.');
      if (this.endedCallback) {
        this.endedCallback();
      }
    });

    this.audioElement.addEventListener('timeupdate', () => {
      if (this.currentSession?.aborted) return;
      if (this.timeUpdateCallback && this.audioElement) {
        this.timeUpdateCallback(this.audioElement.currentTime);
      }
    });
  }

  /**
   * Carica la sorgente audio (URL web, file://, o protocollo asset media://).
   */
  public async load(src: string, initialDuration?: number, token?: number): Promise<void> {
    this.playToken++;

    // 1. Interrompi e ripulisci rigorosamente qualsiasi sessione di caricamento pendente precedente
    if (this.currentSession) {
      this.currentSession.aborted = true;
      if (this.currentSession.cleanup) {
        this.currentSession.cleanup();
      }
      this.currentSession = null;
    }

    if (!this.audioElement) {
      this.ensureAudioElement();
    }

    if (!this.audioElement) {
      throw new Error("WebAudioDriver: Impossibile creare l'elemento Audio (ambiente non-browser).");
    }

    // 2. Reset sincrono preventivo dell'elemento audio per scaricare decoder e sorgenti precedenti
    this.audioElement.pause();
    try {
      this.audioElement.removeAttribute('src');
      this.audioElement.load();
    } catch {}

    const sessionId = ++this.sessionCounter;
    const sessionToken = token !== undefined ? token : sessionId;
    this.currentLoadToken = sessionToken;
    this.fallbackDuration = initialDuration && initialDuration > 0 ? initialDuration : 0;

    let url = src;
    if (
      !src.startsWith('http://') &&
      !src.startsWith('https://') &&
      !src.startsWith('media://') &&
      !src.startsWith('blob:') &&
      !src.startsWith('data:')
    ) {
      url = `media://local?path=${encodeURIComponent(src)}`;
    }

    const session = {
      id: sessionId,
      token: sessionToken,
      src,
      url,
      initialDuration: this.fallbackDuration,
      aborted: false,
      metadataLoaded: false,
      cleanup: undefined as (() => void) | undefined,
    };

    // 3. Listener agganciati determiniscamente alla closure immutabile della specifica sessione
    const onLoadedMetadata = () => {
      if (session.aborted || this.currentSession !== session) return;
      if (session.metadataLoaded) return;
      session.metadataLoaded = true;

      const rawDur = this.audioElement?.duration;
      const dur = typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0;
      console.log(`[WebAudioDriver] Event loadedmetadata (session ${session.id}, token ${session.token}): durata rilevata ${dur}s`);
      if (this.loadedMetadataCallback) {
        this.loadedMetadataCallback(dur, session.token);
      }
      if (this.timeUpdateCallback && this.audioElement) {
        this.timeUpdateCallback(this.audioElement.currentTime);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('webaudio:loadedmetadata', {
            detail: { duration: dur, src: this.audioElement?.src, token: session.token },
          })
        );
      }
    };

    const onError = (e: any) => {
      if (session.aborted || this.currentSession !== session) return;
      const mediaError = this.audioElement?.error;
      // Se non vi è alcun MediaError valido sull'elemento (es. risorsa resettata da load/stop)
      // o se il codice è MEDIA_ERR_ABORTED (code 1 per cambio traccia), non va propagato.
      if (!mediaError || mediaError.code === 1) {
        console.log('[WebAudioDriver] Evento error ignorato (nessun MediaError attivo o MEDIA_ERR_ABORTED).');
        return;
      }
      let desc = 'Errore sconosciuto';
      if (mediaError) {
        switch (mediaError.code) {
          case 2: desc = 'MEDIA_ERR_NETWORK - Errore di rete o protocollo non raggiungibile'; break;
          case 3: desc = 'MEDIA_ERR_DECODE - Errore decodifica codec audio'; break;
          case 4: desc = 'MEDIA_ERR_SRC_NOT_SUPPORTED - Formato non supportato o file inesistente'; break;
        }
      }
      const fullMsg = `[WebAudioDriver Errore] ${desc} (Code: ${mediaError?.code}) - SRC: ${this.audioElement?.src}`;
      console.error(fullMsg, e);
      if (this.errorCallback) {
        this.errorCallback(new Error(fullMsg), session.token);
      }
    };

    this.audioElement.addEventListener('loadedmetadata', onLoadedMetadata);
    this.audioElement.addEventListener('error', onError);

    session.cleanup = () => {
      this.audioElement?.removeEventListener('loadedmetadata', onLoadedMetadata);
      this.audioElement?.removeEventListener('error', onError);
    };

    this.currentSession = session;

    console.log('[WebAudioDriver] load(): File richiesto:', src);
    console.log('[WebAudioDriver] load(): URL generato:', url);

    this.audioElement.src = url;
    this.audioElement.load();

    // Riapplica costantemente il livello di volume impostato per prevenire reset nativi
    this.applyVolume(this.currentVolumePercent);
  }

  public async play(): Promise<boolean> {
    if (!this.audioElement) {
      console.warn('[WebAudioDriver] play(): Impossibile avviare, elemento audio nullo.');
      return false;
    }

    const token = ++this.playToken;
    const session = this.currentSession;
    const loadToken = session ? session.token : this.currentLoadToken;

    // Assicura che la catena Web Audio sia inizializzata
    if (!this.audioContext || !this.mediaSourceNode) {
      this.initWebAudioGraph();
    }

    // Risveglia l'AudioContext se è in stato 'suspended' (requisito policy autoplay dei browser)
    if (this.audioContext && this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
        console.log('[WebAudioDriver] AudioContext risvegliato con successo.');
      } catch (resumeErr) {
        console.warn('[WebAudioDriver] Impossibile risvegliare AudioContext:', resumeErr);
      }
    }

    if (token !== this.playToken || (session && session.aborted)) {
      return false;
    }

    console.log('[WebAudioDriver] play(): Avvio riproduzione su:', this.audioElement.src);
    try {
      await this.audioElement.play();
      if (token !== this.playToken || (session && session.aborted)) {
        return false;
      }
      console.log('[WebAudioDriver] play(): Riproduzione avviata con successo!');
      return true;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        console.log('[WebAudioDriver] play(): Richiesta di riproduzione interrotta da un nuovo cambio traccia o pausa (AbortError gestito).');
        return false;
      }
      if (token !== this.playToken || (session && session.aborted)) {
        return false;
      }
      console.error('[WebAudioDriver] play(): Eccezione durante play():', err);
      if (this.errorCallback) {
        this.errorCallback(err, loadToken);
      }
      throw err;
    }
  }

  public pause(): void {
    this.playToken++;
    if (!this.audioElement) return;
    console.log('[WebAudioDriver] pause()');
    this.audioElement.pause();
  }

  public stop(): void {
    this.playToken++;
    this.currentLoadToken++;
    if (this.currentSession) {
      this.currentSession.aborted = true;
      if (this.currentSession.cleanup) {
        this.currentSession.cleanup();
      }
      this.currentSession = null;
    }
    if (!this.audioElement) return;
    this.audioElement.pause();
    this.audioElement.currentTime = 0;
    try {
      this.audioElement.removeAttribute('src');
      this.audioElement.load();
    } catch {}
  }

  public seek(seconds: number): void {
    if (!this.audioElement) return;
    if (isFinite(seconds) && seconds >= 0) {
      this.audioElement.currentTime = seconds;
    }
  }

  /**
   * Imposta il volume con mappatura cubica percettiva uniforme e de-zippering su GainNode.
   *
   * @param volume Valore percentuale da 0 a 100
   */
  public setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(100, volume));
    this.currentVolumePercent = clamped;
    this.applyVolume(clamped);
  }

  /**
   * Applica il volume al GainNode (unico controllo proporzionale) e mantiene
   * HTMLAudioElement a guadagno unitario (1.0) durante la riproduzione attiva,
   * preservando l'azzeramento in stato di muto.
   */
  private applyVolume(clamped: number): void {
    if (!this.audioElement) {
      this.ensureAudioElement();
    }

    if (clamped === 0) {
      if (this.audioElement) {
        this.audioElement.volume = 0;
      }
      if (this.audioContext && this.gainNode) {
        const currentTime = this.audioContext.currentTime;
        this.gainNode.gain.cancelScheduledValues(currentTime);
        this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, currentTime);
        this.gainNode.gain.linearRampToValueAtTime(0, currentTime + 0.05);
      }
      console.log('[WebAudioDriver] Volume: 0% (Muto)');
      return;
    }

    // Formula cubica percettiva uniforme: gain = (slider / 100)^3 * MAX_GAIN
    const normalized = clamped / 100;
    const calculatedGain = Math.pow(normalized, 3) * WebAudioDriver.MAX_GAIN;

    // 1. Gestione GainNode con cancellazione rigorosa di rampe pregresse e rampa lineare di 50ms (0.05s)
    if (this.audioContext && this.gainNode) {
      const currentTime = this.audioContext.currentTime;
      this.gainNode.gain.cancelScheduledValues(currentTime);
      this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, currentTime);
      this.gainNode.gain.linearRampToValueAtTime(calculatedGain, currentTime + 0.05);
    }

    // 2. Controllo sull'elemento nativo:
    // GainNode è l'unico controllo proporzionale del volume. HTMLAudioElement.volume
    // viene mantenuto a 1.0 (guadagno unitario) durante la riproduzione per evitare
    // la doppia attenuazione a cascata, preservando il muto (0.0) quando clamped === 0.
    if (this.audioElement) {
      this.audioElement.volume = 1.0;
    }

    console.log(
      `[WebAudioDriver] Slider: ${clamped}% -> Gain applicato: ${(calculatedGain * 100).toFixed(3)}% (Tetto 100%: ${(WebAudioDriver.MAX_GAIN * 100)}%)`
    );
  }

  public getCurrentTime(): number {
    return this.audioElement ? this.audioElement.currentTime : 0;
  }

  public getDuration(): number {
    if (this.audioElement && !isNaN(this.audioElement.duration) && isFinite(this.audioElement.duration) && this.audioElement.duration > 0) {
      return this.audioElement.duration;
    }
    return this.fallbackDuration;
  }

  public onEnded(callback: () => void): void {
    this.endedCallback = callback;
  }

  public onTimeUpdate(callback: (currentTime: number) => void): void {
    this.timeUpdateCallback = callback;
  }

  public onError(callback: (err: Error, token?: number) => void): void {
    this.errorCallback = callback;
  }

  public onLoadedMetadata(callback: (duration: number, token?: number) => void): void {
    this.loadedMetadataCallback = callback;
  }

  /**
   * Restituisce l'elemento HTMLAudioElement sottostante per configurazioni avanzate.
   */
  public getNativeElement(): HTMLAudioElement | null {
    return this.audioElement;
  }

  /**
   * Restituisce il GainNode Web Audio API per ispezione / test.
   */
  public getGainNode(): GainNode | null {
    return this.gainNode;
  }

  /**
   * Restituisce l'AudioContext Web Audio API per ispezione / test.
   */
  public getAudioContext(): AudioContext | null {
    return this.audioContext;
  }

  /**
   * Collega o rimuove un processore insert opzionale in serie tra
   * MediaElementAudioSourceNode e GainNode. Se factory è null, ripristina il
   * percorso diretto originale senza nodi intermedi.
   */
  public setInsertEffect(factory: WebAudioInsertFactory | null): void {
    if (this.insertFactory === factory) return;
    this.insertFactory = factory;

    if (!this.audioContext || !this.mediaSourceNode || !this.gainNode) {
      return;
    }

    if (typeof this.mediaSourceNode.disconnect === 'function') {
      try {
        this.mediaSourceNode.disconnect();
      } catch {}
    }

    if (this.activeInsert) {
      const prev = this.activeInsert;
      this.activeInsert = null;
      if (typeof prev.output.disconnect === 'function') {
        try {
          prev.output.disconnect(this.gainNode);
        } catch {
          try {
            prev.output.disconnect();
          } catch {}
        }
      }
      try {
        prev.dispose?.();
      } catch (e) {
        console.warn('[WebAudioDriver] Errore dispose insert:', e);
      }
    }

    this.wireSourceToGain();
  }

  /**
   * Restituisce l'eventuale istanza insert attiva per ispezione / test.
   */
  public getActiveInsert(): IWebAudioInsert | null {
    return this.activeInsert;
  }

  private wireSourceToGain(): void {
    if (!this.audioContext || !this.mediaSourceNode || !this.gainNode) return;

    if (this.insertFactory) {
      let candidate: IWebAudioInsert | null = null;
      try {
        candidate = this.insertFactory(this.audioContext);
        this.mediaSourceNode.connect(candidate.input);
        candidate.output.connect(this.gainNode);
        this.activeInsert = candidate;
        return;
      } catch (e) {
        console.warn('[WebAudioDriver] Errore inizializzazione insert (fallback diretto):', e);
        this.activeInsert = null;
        if (typeof this.mediaSourceNode.disconnect === 'function') {
          try {
            this.mediaSourceNode.disconnect();
          } catch {}
        }
        try {
          candidate?.dispose?.();
        } catch {}
      }
    }

    // Collegamento diretto: Source -> GainNode -> Destination (nessun compressore)
    this.mediaSourceNode.connect(this.gainNode);
  }

  private ensureAudioElement(): void {
    if (typeof Audio !== 'undefined') {
      this.audioElement = new Audio();
      this.audioElement.crossOrigin = 'anonymous';
      this.attachListeners();
      this.initWebAudioGraph();
    }
  }
}
