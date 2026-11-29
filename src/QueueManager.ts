import { Track, RepeatMode } from './types.js';

/**
 * Gestore avanzato della coda di riproduzione con supporto per:
 * - Code separate: originale e attiva
 * - Shuffle reale tramite algoritmo Fisher-Yates (mantenendo il brano corrente in cima)
 * - Cronologia bidirezionale (historyStack) per previous() affidabile anche in modalità shuffle
 * - Modalità di ripetizione ('off', 'all', 'one')
 */
export class QueueManager {
  private originalQueue: Track[] = [];
  private activeQueue: Track[] = [];
  private currentIndex: number = -1;
  private historyStack: Track[] = [];
  private isShuffle: boolean = false;
  private repeatMode: RepeatMode = 'off';

  /**
   * Inizializza o sostituisce la coda dei brani.
   * @param tracks Lista di tracce da caricare
   * @param startIndex Indice di partenza (default 0)
   */
  public setQueue(tracks: Track[], startIndex: number = 0): void {
    if (tracks.length === 0) {
      this.originalQueue = [];
      this.activeQueue = [];
      this.currentIndex = -1;
      this.historyStack = [];
      return;
    }

    this.originalQueue = [...tracks];
    this.historyStack = [];

    const safeIndex = Math.max(0, Math.min(startIndex, tracks.length - 1));

    if (this.isShuffle) {
      const selectedTrack = tracks[safeIndex];
      const remainingTracks = tracks.filter((_, idx) => idx !== safeIndex);
      this.shuffleArray(remainingTracks);
      this.activeQueue = [selectedTrack, ...remainingTracks];
      this.currentIndex = 0;
    } else {
      this.activeQueue = [...tracks];
      this.currentIndex = safeIndex;
    }
  }

  /**
   * Restituisce la traccia correntemente attiva.
   */
  public getCurrentTrack(): Track | null {
    if (this.currentIndex >= 0 && this.currentIndex < this.activeQueue.length) {
      return this.activeQueue[this.currentIndex];
    }
    return null;
  }

  /**
   * Restituisce l'indice corrente nella coda attiva.
   */
  public getCurrentIndex(): number {
    return this.currentIndex;
  }

  /**
   * Avanza alla traccia successiva rispettando repeatMode e shuffle.
   * Salva il brano corrente nella historyStack.
   * @param skipRepeatOne Se true, forza l'avanzamento anche se repeatMode === 'one' (es. click manuale dell'utente su Next)
   */
  public next(skipRepeatOne: boolean = false): Track | null {
    const current = this.getCurrentTrack();
    if (!current) {
      return null;
    }

    // Modalità 'one': se la traccia termina naturalmente viene ripetuta,
    // ma se l'utente preme esplicitamente 'Next', skipRepeatOne = true forza l'avanzamento.
    if (this.repeatMode === 'one' && !skipRepeatOne) {
      return current;
    }

    // Salva nella cronologia prima di passare al brano successivo
    this.historyStack.push(current);

    // C'è ancora almeno un brano nella coda attiva?
    if (this.currentIndex < this.activeQueue.length - 1) {
      this.currentIndex++;
      return this.getCurrentTrack();
    }

    // Siamo giunti alla fine della coda attiva
    if (this.repeatMode === 'all' || (this.repeatMode === 'one' && skipRepeatOne)) {
      if (this.isShuffle && this.activeQueue.length > 1) {
        // In shuffle e repeat all, rimescola mantenendo la variazione
        const tracks = [...this.originalQueue];
        this.shuffleArray(tracks);
        this.activeQueue = tracks;
        this.currentIndex = 0;
      } else {
        this.currentIndex = 0;
      }
      return this.getCurrentTrack();
    }

    // repeatMode === 'off': fine della riproduzione
    return null;
  }

  /**
   * Risale la cronologia esatta di riproduzione.
   * Se historyStack contiene brani, estrae l'ultimo brano riprodotto
   * garantendo il ripristino deterministico della sequenza, anche in shuffle.
   */
  public previous(): Track | null {
    if (this.historyStack.length > 0) {
      const previousTrack = this.historyStack.pop()!;
      
      // Sincronizza l'indice nella activeQueue
      const activeIdx = this.activeQueue.findIndex(t => t.id === previousTrack.id);
      if (activeIdx !== -1) {
        this.currentIndex = activeIdx;
      } else {
        // Se non trovato per modifiche dinamiche, lo reinserisce
        this.activeQueue.splice(this.currentIndex, 0, previousTrack);
      }

      return previousTrack;
    }

    // Se non c'è cronologia precedente:
    if (this.currentIndex > 0) {
      this.currentIndex--;
      return this.getCurrentTrack();
    }

    // Siamo all'inizio assoluto
    return this.getCurrentTrack();
  }

  /**
   * Attiva o disattiva la modalità Shuffle reale.
   * In attivazione: riorganizza activeQueue con Fisher-Yates lasciando il brano corrente in cima.
   * In disattivazione: ripristina l'ordine originale sincronizzando l'indice sul brano corrente.
   */
  public setShuffle(enabled: boolean): void {
    if (this.isShuffle === enabled) {
      return;
    }

    this.isShuffle = enabled;
    const current = this.getCurrentTrack();

    if (enabled) {
      if (current) {
        // Isola il brano corrente e mescola gli altri
        const others = this.originalQueue.filter(t => t.id !== current.id);
        this.shuffleArray(others);
        this.activeQueue = [current, ...others];
        this.currentIndex = 0;
      } else {
        this.activeQueue = [...this.originalQueue];
        this.shuffleArray(this.activeQueue);
        this.currentIndex = this.activeQueue.length > 0 ? 0 : -1;
      }
    } else {
      // Ripristina l'ordine originale
      this.activeQueue = [...this.originalQueue];
      if (current) {
        const originalIndex = this.activeQueue.findIndex(t => t.id === current.id);
        this.currentIndex = originalIndex !== -1 ? originalIndex : 0;
      }
    }
  }

  /**
   * Alterna lo stato di Shuffle.
   */
  public toggleShuffle(): boolean {
    this.setShuffle(!this.isShuffle);
    return this.isShuffle;
  }

  /**
   * Imposta la modalità di ripetizione.
   */
  public setRepeatMode(mode: RepeatMode): void {
    this.repeatMode = mode;
  }

  /**
   * Cicla tra le modalità di ripetizione: 'off' -> 'all' -> 'one' -> 'off'
   */
  public cycleRepeatMode(): RepeatMode {
    switch (this.repeatMode) {
      case 'off':
        this.repeatMode = 'all';
        break;
      case 'all':
        this.repeatMode = 'one';
        break;
      case 'one':
        this.repeatMode = 'off';
        break;
    }
    return this.repeatMode;
  }

  public getRepeatMode(): RepeatMode {
    return this.repeatMode;
  }

  public getIsShuffle(): boolean {
    return this.isShuffle;
  }

  public getOriginalQueue(): Track[] {
    return [...this.originalQueue];
  }

  public getActiveQueue(): Track[] {
    return [...this.activeQueue];
  }

  public getHistory(): Track[] {
    return [...this.historyStack];
  }

  /**
   * Rimuove una o più tracce dalla coda attiva, dalla coda originale e dalla historyStack,
   * mantenendo allineato currentIndex senza interrompere la riproduzione se la traccia attiva rimane valida.
   */
  public removeTracks(trackIds: string[] | Set<string>): {
    removedCount: number;
    removedCurrent: boolean;
    nextTrack: Track | null;
  } {
    const idSet = trackIds instanceof Set ? trackIds : new Set(trackIds);
    if (idSet.size === 0) {
      return {
        removedCount: 0,
        removedCurrent: false,
        nextTrack: this.getCurrentTrack(),
      };
    }

    const prevCurrent = this.getCurrentTrack();
    const prevActiveLength = this.activeQueue.length;

    this.originalQueue = this.originalQueue.filter((t) => !idSet.has(t.id));
    this.activeQueue = this.activeQueue.filter((t) => !idSet.has(t.id));
    this.historyStack = this.historyStack.filter((t) => !idSet.has(t.id));

    const removedCount = prevActiveLength - this.activeQueue.length;

    if (this.activeQueue.length === 0) {
      this.currentIndex = -1;
      return {
        removedCount,
        removedCurrent: Boolean(prevCurrent && idSet.has(prevCurrent.id)),
        nextTrack: null,
      };
    }

    if (prevCurrent && !idSet.has(prevCurrent.id)) {
      const preservedIndex = this.activeQueue.findIndex((t) => t.id === prevCurrent.id);
      this.currentIndex = preservedIndex !== -1 ? preservedIndex : 0;
      return {
        removedCount,
        removedCurrent: false,
        nextTrack: this.getCurrentTrack(),
      };
    }

    const removedCurrent = Boolean(prevCurrent && idSet.has(prevCurrent.id));
    if (this.currentIndex < 0) {
      this.currentIndex = 0;
    } else if (this.currentIndex >= this.activeQueue.length) {
      this.currentIndex = this.activeQueue.length - 1;
    }

    return {
      removedCount,
      removedCurrent,
      nextTrack: this.getCurrentTrack(),
    };
  }

  /**
   * Algoritmo di mescolamento Fisher-Yates (in-place).
   */
  private shuffleArray<T>(array: T[]): void {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
  }
}
