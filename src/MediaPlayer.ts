import { EventEmitter } from './EventEmitter.js';
import { Track, PlaybackState, RepeatMode, Group, Playlist } from './types.js';
import { QueueManager } from './QueueManager.js';
import { AudioController, MockAudioDriver } from './AudioController.js';
import { LibraryManager } from './LibraryManager.js';

/**
 * Facade principale del Media Player:
 * Orchestra AudioController, QueueManager e LibraryManager,
 * esponendo un'interfaccia unificata e reattiva per il frontend o i test headless.
 */
export class MediaPlayer extends EventEmitter {
  public readonly audio: AudioController;
  public readonly queue: QueueManager;
  public readonly library: LibraryManager;
  private lastError: string | null = null;
  private currentRequestId: number = 0;
  private advanceHandlingRequestId: number = 0;

  private get isHandlingAdvance(): boolean {
    return this.advanceHandlingRequestId !== 0 && this.advanceHandlingRequestId === this.currentRequestId;
  }

  constructor(customAudioController?: AudioController) {
    super();
    this.audio = customAudioController || new AudioController(new MockAudioDriver());
    this.queue = new QueueManager();
    this.library = new LibraryManager();

    this.bindEvents();
  }

  private bindEvents(): void {
    // Al termine naturale del brano, avanza in automatico
    this.audio.on('trackEnd', () => {
      this.handleTrackEnd().catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('[MediaPlayer] Errore durante l\'avanzamento automatico della traccia:', err);
      });
    });

    // Ascolto degli errori del driver audio (avanza solo se non già gestito dal chiamante)
    this.audio.on('error', (err: Error) => {
      this.lastError = err?.message || 'Errore durante la riproduzione audio';
      this.emitStateChange();

      if (this.isHandlingAdvance) {
        return;
      }

      this.advanceAfterError().catch((advanceErr) => {
        if (advanceErr?.name === 'AbortError') return;
        console.warn('[MediaPlayer] Errore durante l\'avanzamento dopo errore audio:', advanceErr);
      });
    });

    // Inoltra gli aggiornamenti temporali
    this.audio.on('timeUpdate', () => {
      this.emitStateChange();
    });

    this.audio.on('loadedmetadata', (data) => {
      this.emit('loadedmetadata', data);
      this.emitStateChange();
    });

    this.audio.on('play', () => {
      this.lastError = null;
      this.emitStateChange();
    });
    this.audio.on('pause', () => this.emitStateChange());
    this.audio.on('stop', () => this.emitStateChange());
    this.audio.on('volumeChange', () => this.emitStateChange());
    this.audio.on('seek', () => this.emitStateChange());
  }

  private async advanceAfterError(): Promise<void> {
    const requestId = ++this.currentRequestId;
    this.advanceHandlingRequestId = requestId;
    try {
      const repeatMode = this.queue.getRepeatMode();
      if (repeatMode === 'one') {
        // Non ripetere all'infinito una traccia guasta
        this.audio.stop();
        this.emitStateChange();
        return;
      }

      const totalTracks = this.queue.getActiveQueue().length;
      let attempts = 0;
      while (attempts < Math.max(1, totalTracks)) {
        if (requestId !== this.currentRequestId) return;
        attempts++;
        const nextTrack = this.queue.next();
        if (!nextTrack) {
          this.audio.stop();
          break;
        }
        try {
          await this.audio.loadTrack(nextTrack);
          if (requestId !== this.currentRequestId) return;
          const started = await this.audio.play();
          if (requestId !== this.currentRequestId) return;
          if (!started) return;
          this.lastError = null;
          this.emitStateChange();
          return;
        } catch (err: any) {
          if (requestId !== this.currentRequestId) return;
          this.lastError = err?.message || `Errore caricamento traccia: ${nextTrack.title}`;
          this.emitStateChange();
        }
      }
      if (requestId === this.currentRequestId) {
        this.audio.stop();
        this.emitStateChange();
      }
    } finally {
      if (this.advanceHandlingRequestId === requestId) {
        this.advanceHandlingRequestId = 0;
      }
    }
  }

  private async handleTrackEnd(): Promise<void> {
    const requestId = ++this.currentRequestId;
    this.advanceHandlingRequestId = requestId;
    try {
      const repeatMode = this.queue.getRepeatMode();

      if (repeatMode === 'one') {
        // Ripeti traccia corrente (senza loop infinito in caso di errore)
        const current = this.queue.getCurrentTrack();
        if (current) {
          try {
            await this.audio.loadTrack(current);
            if (requestId !== this.currentRequestId) return;
            const started = await this.audio.play();
            if (requestId !== this.currentRequestId) return;
            if (!started) return;
          } catch (err: any) {
            if (requestId !== this.currentRequestId) return;
            this.lastError = err?.message || 'Errore durante la ripetizione della traccia';
            this.audio.stop();
            this.emitStateChange();
          }
        }
        return;
      }

      const totalTracks = this.queue.getActiveQueue().length;
      let attempts = 0;
      while (attempts < Math.max(1, totalTracks)) {
        if (requestId !== this.currentRequestId) return;
        attempts++;
        const nextTrack = this.queue.next();
        if (!nextTrack) {
          this.audio.stop();
          break;
        }
        try {
          await this.audio.loadTrack(nextTrack);
          if (requestId !== this.currentRequestId) return;
          const started = await this.audio.play();
          if (requestId !== this.currentRequestId) return;
          if (!started) return;
          this.lastError = null;
          this.emitStateChange();
          return;
        } catch (err: any) {
          if (requestId !== this.currentRequestId) return;
          if (err?.name === 'AbortError') {
            return;
          }
          console.warn("[MediaPlayer] Errore durante l'avanzamento automatico della traccia:", err);
          this.lastError = err?.message || `Errore su traccia: ${nextTrack.title}`;
          this.emitStateChange();
        }
      }
      if (requestId === this.currentRequestId) {
        this.audio.stop();
        this.emitStateChange();
      }
    } finally {
      if (this.advanceHandlingRequestId === requestId) {
        this.advanceHandlingRequestId = 0;
      }
    }
  }

  /**
   * Carica una lista di tracce nella coda e avvia facoltativamente la riproduzione.
   */
  public async loadQueue(tracks: Track[], startIndex: number = 0, autoPlay: boolean = true): Promise<void> {
    const requestId = ++this.currentRequestId;
    this.queue.setQueue(tracks, startIndex);
    const trackToPlay = this.queue.getCurrentTrack();

    if (trackToPlay) {
      if (autoPlay) {
        this.advanceHandlingRequestId = requestId;
        try {
          let attempts = 0;
          const totalTracks = tracks.length;
          let current: Track | null = trackToPlay;
          while (current && attempts < Math.max(1, totalTracks)) {
            if (requestId !== this.currentRequestId) return;
            attempts++;
            try {
              await this.audio.loadTrack(current);
              if (requestId !== this.currentRequestId) return;
              const started = await this.audio.play();
              if (requestId !== this.currentRequestId) return;
              if (!started) {
                // Operazione superata (token invalidato): non è un errore di riproduzione
                return;
              }
              this.lastError = null;
              this.emitStateChange();
              return;
            } catch (err: any) {
              if (requestId !== this.currentRequestId) return;
              this.lastError = err?.message || `Errore caricamento: ${current.title}`;
              this.emitStateChange();
              if (this.queue.getRepeatMode() === 'one') {
                this.audio.stop();
                break;
              }
              current = this.queue.next();
            }
          }
          if (requestId === this.currentRequestId) {
            this.audio.stop();
          }
        } finally {
          if (this.advanceHandlingRequestId === requestId) {
            this.advanceHandlingRequestId = 0;
          }
        }
      } else {
        try {
          await this.audio.loadTrack(trackToPlay);
        } catch (err: any) {
          if (requestId === this.currentRequestId) {
            this.lastError = err?.message || 'Errore durante il caricamento';
          }
        }
      }
    }
    if (requestId === this.currentRequestId) {
      this.emitStateChange();
    }
  }

  /**
   * Riproduce una traccia specifica impostando la coda.
   */
  public async playTrack(track: Track, contextTracks?: Track[]): Promise<void> {
    const queueTracks = contextTracks && contextTracks.length > 0 ? contextTracks : [track];
    const index = queueTracks.findIndex((t) => t.id === track.id);
    await this.loadQueue(queueTracks, index !== -1 ? index : 0, true);
  }

  /**
   * Alterna play / pause.
   */
  public async togglePlay(): Promise<void> {
    const requestId = ++this.currentRequestId;
    this.advanceHandlingRequestId = 0;
    if (this.audio.getIsPlaying()) {
      this.audio.pause();
    } else {
      if (!this.audio.getCurrentTrack() && this.queue.getCurrentTrack()) {
        await this.audio.loadTrack(this.queue.getCurrentTrack()!);
        if (requestId !== this.currentRequestId) return;
      }
      try {
        const started = await this.audio.play();
        if (requestId !== this.currentRequestId) return;
        if (!started) {
          this.lastError = 'Impossibile avviare la riproduzione';
          this.emitStateChange();
        } else {
          this.lastError = null;
        }
      } catch (err: any) {
        if (requestId !== this.currentRequestId) return;
        this.lastError = err?.message || 'Errore durante la riproduzione';
        this.emitStateChange();
        throw err;
      }
    }
    if (requestId === this.currentRequestId) {
      this.emitStateChange();
    }
  }

  /**
   * Passa alla traccia successiva (click manuale utente, forza l'avanzamento anche con repeatMode='one').
   */
  public async next(): Promise<Track | null> {
    const requestId = ++this.currentRequestId;
    this.advanceHandlingRequestId = 0;
    const nextTrack = this.queue.next(true);
    if (nextTrack) {
      try {
        await this.audio.loadTrack(nextTrack);
        if (requestId !== this.currentRequestId) return nextTrack;
        const started = await this.audio.play();
        if (requestId !== this.currentRequestId) return nextTrack;
        if (started) {
          this.lastError = null;
        }
      } catch (err: any) {
        if (requestId !== this.currentRequestId) return nextTrack;
        this.lastError = err?.message || `Errore avanzamento su: ${nextTrack.title}`;
        this.emitStateChange();
        throw err;
      }
    } else {
      this.audio.stop();
    }
    if (requestId === this.currentRequestId) {
      this.emitStateChange();
    }
    return nextTrack;
  }

  /**
   * Torna alla traccia precedente risalendo la historyStack.
   */
  public async previous(): Promise<Track | null> {
    const requestId = ++this.currentRequestId;
    this.advanceHandlingRequestId = 0;
    // Se siamo oltre i 3 secondi di riproduzione, riavvolge il brano corrente (comportamento standard)
    if (this.audio.getCurrentTime() > 3) {
      this.audio.seek(0);
      this.emitStateChange();
      return this.queue.getCurrentTrack();
    }

    const prevTrack = this.queue.previous();
    if (prevTrack) {
      try {
        await this.audio.loadTrack(prevTrack);
        if (requestId !== this.currentRequestId) return prevTrack;
        const started = await this.audio.play();
        if (requestId !== this.currentRequestId) return prevTrack;
        if (started) {
          this.lastError = null;
        }
      } catch (err: any) {
        if (requestId !== this.currentRequestId) return prevTrack;
        this.lastError = err?.message || `Errore ritorno su: ${prevTrack.title}`;
        this.emitStateChange();
        throw err;
      }
    }
    if (requestId === this.currentRequestId) {
      this.emitStateChange();
    }
    return prevTrack;
  }

  /**
   * Attiva/disattiva shuffle.
   */
  public toggleShuffle(): boolean {
    const isShuffle = this.queue.toggleShuffle();
    this.emitStateChange();
    return isShuffle;
  }

  public setShuffle(enabled: boolean): void {
    this.queue.setShuffle(enabled);
    this.emitStateChange();
  }

  /**
   * Imposta o cicla il repeatMode.
   */
  public setRepeatMode(mode: RepeatMode): void {
    this.queue.setRepeatMode(mode);
    this.emitStateChange();
  }

  public cycleRepeatMode(): RepeatMode {
    const newMode = this.queue.cycleRepeatMode();
    this.emitStateChange();
    return newMode;
  }

  /**
   * Imposta il livello del volume (0 - 100) e notifica lo stato.
   */
  public setVolume(volume: number): void {
    this.audio.setVolume(volume);
    this.emitStateChange();
  }

  /**
   * Salta a una posizione temporale (in secondi) e notifica lo stato.
   */
  public seek(seconds: number): void {
    this.audio.seek(seconds);
    this.emitStateChange();
  }

  /**
   * Operazione rapida di catalogazione "on-the-fly".
   */
  public assignOrCreateGroup(trackId: string, groupName: string): Group {
    return this.library.assignOrCreateGroup(trackId, groupName);
  }

  /**
   * Rimuove tracce dalla coda attiva e dalla cronologia.
   * Se il brano corrente non è coinvolto, la riproduzione continua senza interruzioni;
   * se invece viene rimosso, avanza in modo pulito al successivo o ferma il player se la coda è vuota.
   */
  public async removeTracksFromQueue(trackIds: string[]): Promise<void> {
    if (!Array.isArray(trackIds) || trackIds.length === 0) return;

    const { removedCount, removedCurrent, nextTrack } = this.queue.removeTracks(trackIds);
    if (removedCount === 0 && !removedCurrent) return;

    if (!removedCurrent) {
      this.emitStateChange();
      return;
    }

    const wasPlaying = this.audio.getIsPlaying();
    const requestId = ++this.currentRequestId;
    this.advanceHandlingRequestId = 0;

    if (!nextTrack) {
      this.audio.stop();
      this.lastError = null;
      this.emitStateChange();
      return;
    }

    try {
      await this.audio.loadTrack(nextTrack);
      if (requestId !== this.currentRequestId) return;
      if (wasPlaying) {
        const started = await this.audio.play();
        if (requestId !== this.currentRequestId) return;
        if (!started) return;
      }
      this.lastError = null;
    } catch (err: any) {
      if (requestId !== this.currentRequestId) return;
      this.lastError = err?.message || `Errore caricamento traccia: ${nextTrack.title}`;
      this.audio.stop();
    }

    if (requestId === this.currentRequestId) {
      this.emitStateChange();
    }
  }

  /**
   * Restituisce l'istantanea dello stato di riproduzione.
   */
  public getState(): PlaybackState {
    const currentTrack = this.queue.getCurrentTrack();
    return {
      currentTrack,
      isPlaying: this.audio.getIsPlaying(),
      currentTime: this.audio.getCurrentTime(),
      duration: this.audio.getDuration(),
      volume: this.audio.getVolume(),
      isShuffle: this.queue.getIsShuffle(),
      repeatMode: this.queue.getRepeatMode(),
      lastError: this.lastError,
    };
  }

  private emitStateChange(): void {
    this.emit('stateChange', this.getState());
  }
}
