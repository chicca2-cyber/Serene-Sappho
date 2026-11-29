import { EventEmitter } from './EventEmitter.js';
import { Track } from './types.js';

/**
 * Interfaccia del Driver Audio: consente di scambiare il motore a riga di comando (Mock)
 * con un'implementazione reale (HTML5 Audio, Web Audio API, Howler o Rodio) in modo trasparente.
 */
export interface IAudioDriver {
  load(src: string, initialDuration?: number, token?: number): Promise<void> | void;
  play(): Promise<boolean> | boolean;
  pause(): void;
  stop(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void; // 0 - 100
  getCurrentTime(): number;
  getDuration(): number;
  onEnded(callback: () => void): void;
  onTimeUpdate(callback: (currentTime: number) => void): void;
  onError(callback: (err: Error, token?: number) => void): void;
  onLoadedMetadata?(callback: (duration: number, token?: number) => void): void;
}

/**
 * Driver Mock per test a riga di comando e ambienti headless.
 * Non richiede dispositivi audio fisici e permette il controllo deterministico del tempo.
 */
export class MockAudioDriver implements IAudioDriver {
  private currentTime: number = 0;
  private duration: number = 0;
  private isPlaying: boolean = false;
  private volume: number = 80;
  private currentToken?: number;

  private endedCallback?: () => void;
  private timeUpdateCallback?: (time: number) => void;
  private errorCallback?: (err: Error, token?: number) => void;

  public load(src: string, initialDuration: number = 180, token?: number): void {
    this.stop();
    this.currentTime = 0;
    this.duration = initialDuration;
    this.currentToken = token;
  }

  public play(): Promise<boolean> {
    this.isPlaying = true;
    return Promise.resolve(true);
  }

  public pause(): void {
    this.isPlaying = false;
  }

  public stop(): void {
    this.isPlaying = false;
    this.currentTime = 0;
  }

  public seek(seconds: number): void {
    this.currentTime = Math.max(0, Math.min(seconds, this.duration));
    if (this.timeUpdateCallback) {
      this.timeUpdateCallback(this.currentTime);
    }
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(volume, 100));
  }

  public getCurrentTime(): number {
    return this.currentTime;
  }

  public getDuration(): number {
    return this.duration;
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

  private loadedMetadataCallback?: (duration: number, token?: number) => void;
  public onLoadedMetadata(callback: (duration: number, token?: number) => void): void {
    this.loadedMetadataCallback = callback;
  }

  /**
   * Utility di test: triggera un evento loadedmetadata sul driver audio con eventuale token.
   */
  public triggerLoadedMetadata(duration: number, token?: number): void {
    if (this.loadedMetadataCallback) {
      this.loadedMetadataCallback(duration, token !== undefined ? token : this.currentToken);
    }
  }

  /**
   * Utility di test: triggera un errore sul driver audio con eventuale token.
   */
  public triggerError(err: Error, token?: number): void {
    if (this.errorCallback) {
      this.errorCallback(err, token !== undefined ? token : this.currentToken);
    }
  }

  /**
   * Utility di test: fa avanzare artificialmente il cursore di riproduzione.
   */
  public advanceTime(seconds: number): void {
    if (!this.isPlaying) return;

    this.currentTime += seconds;
    if (this.currentTime >= this.duration) {
      this.currentTime = this.duration;
      this.isPlaying = false;
      if (this.timeUpdateCallback) {
        this.timeUpdateCallback(this.currentTime);
      }
      if (this.endedCallback) {
        this.endedCallback();
      }
    } else {
      if (this.timeUpdateCallback) {
        this.timeUpdateCallback(this.currentTime);
      }
    }
  }

  /**
   * Utility di test: forza l'evento di fine traccia.
   */
  public triggerEnded(): void {
    this.currentTime = this.duration;
    this.isPlaying = false;
    if (this.endedCallback) {
      this.endedCallback();
    }
  }
}

/**
 * Controller Audio ad alto livello con architettura a eventi disaccoppiata.
 */
export class AudioController extends EventEmitter {
  private driver: IAudioDriver;
  private currentTrack: Track | null = null;
  private isPlaying: boolean = false;
  private volume: number = 80;
  private operationToken: number = 0;
  private currentTrackToken?: number;

  constructor(driver?: IAudioDriver) {
    super();
    this.driver = driver || new MockAudioDriver();
    this.setupDriverListeners();
    this.driver.setVolume(this.volume);
  }

  private setupDriverListeners(): void {
    this.driver.onEnded(() => {
      this.isPlaying = false;
      this.emit('trackEnd', this.currentTrack);
    });

    if (this.driver.onLoadedMetadata) {
      this.driver.onLoadedMetadata((duration: number, token?: number) => {
        // Se il driver fornisce il token dell'operazione e questo non coincide con la traccia attiva
        // né con l'operazione in corso, l'evento appartiene a una richiesta precedente e va scartato.
        if (token !== undefined && token !== this.currentTrackToken && token !== this.operationToken) {
          return;
        }
        if (this.currentTrack && (!this.currentTrack.duration || this.currentTrack.duration <= 0)) {
          if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
            this.currentTrack.duration = duration;
          }
        }
        this.emit('loadedmetadata', { track: this.currentTrack, duration });
        this.emit('timeUpdate', {
          currentTime: this.driver.getCurrentTime(),
          duration: duration > 0 ? duration : (this.currentTrack ? this.currentTrack.duration : 0),
        });
      });
    }

    this.driver.onTimeUpdate((currentTime: number) => {
      const driverDuration = this.driver.getDuration();
      const fallbackDuration = this.currentTrack ? this.currentTrack.duration : 0;
      const finalDuration = driverDuration > 0 ? driverDuration : fallbackDuration;

      if (this.currentTrack && (!this.currentTrack.duration || this.currentTrack.duration <= 0) && driverDuration > 0) {
        this.currentTrack.duration = driverDuration;
      }

      this.emit('timeUpdate', {
        currentTime,
        duration: finalDuration,
      });
    });

    this.driver.onError((err: Error, token?: number) => {
      // Se il driver fornisce il token dell'operazione e questo non coincide con la traccia attiva
      // né con l'operazione in corso, l'errore appartiene a una richiesta precedente e va scartato.
      if (token !== undefined && token !== this.currentTrackToken && token !== this.operationToken) {
        return;
      }
      this.isPlaying = false;
      this.emit('error', err);
    });
  }

  public async loadTrack(track: Track): Promise<void> {
    const token = ++this.operationToken;
    this.isPlaying = false;
    this.currentTrack = track;
    this.currentTrackToken = undefined; // Invalida immediatamente il token precedente durante il caricamento
    try {
      await this.driver.load(track.filePath, track.duration, token);
      if (token !== this.operationToken) return;
      this.currentTrackToken = token;
      this.emit('trackLoaded', track);
    } catch (err) {
      if (token === this.operationToken) {
        this.isPlaying = false;
        throw err;
      }
      return;
    }
  }

  public async play(): Promise<boolean> {
    if (!this.currentTrack) return false;
    const token = ++this.operationToken;
    try {
      const started = await this.driver.play();
      if (!started || token !== this.operationToken) {
        if (token === this.operationToken) {
          this.isPlaying = false;
        }
        return false;
      }
      this.isPlaying = true;
      this.emit('play', this.currentTrack);
      return true;
    } catch (err) {
      if (token === this.operationToken) {
        this.isPlaying = false;
        throw err;
      }
      return false;
    }
  }

  public pause(): void {
    this.operationToken++;
    this.driver.pause();
    this.isPlaying = false;
    this.emit('pause', this.currentTrack);
  }

  public stop(): void {
    this.operationToken++;
    this.currentTrackToken = 0;
    this.driver.stop();
    this.isPlaying = false;
    this.emit('stop');
  }

  public seek(seconds: number): void {
    this.driver.seek(seconds);
    this.emit('seek', seconds);
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(volume, 100));
    this.driver.setVolume(this.volume);
    this.emit('volumeChange', this.volume);
  }

  public getVolume(): number {
    return this.volume;
  }

  public getCurrentTime(): number {
    return this.driver.getCurrentTime();
  }

  public getDuration(): number {
    const driverDuration = this.driver.getDuration();
    if (driverDuration > 0) return driverDuration;
    return this.currentTrack ? this.currentTrack.duration : 0;
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public getCurrentTrack(): Track | null {
    return this.currentTrack;
  }

  /**
   * Fornisce accesso al driver sottostante (per triggerare simulazioni di test).
   */
  public getDriver(): IAudioDriver {
    return this.driver;
  }
}
