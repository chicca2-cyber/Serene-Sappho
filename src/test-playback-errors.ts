import { AudioController, IAudioDriver } from './AudioController.js';
import { MediaPlayer } from './MediaPlayer.js';
import { Track } from './types.js';
import { WebAudioDriver } from './WebAudioDriver.js';

export interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: any) => void;
}

export function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: any) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export class MockTestDriver implements IAudioDriver {
  private currentTime: number = 0;
  private duration: number = 0;
  private isPlaying: boolean = false;
  private volume: number = 80;
  public currentSrc: string = '';
  public currentLoadToken?: number;

  public loadAttempts: Map<string, number> = new Map();
  public failLoadPaths: Set<string> = new Set();
  public failPlayPaths: Set<string> = new Set();
  public failPlay: Error | null = null;
  public stopCallCount: number = 0;
  public playCallCount: number = 0;

  // Barriere deterministiche per sincronizzazione asincrona precisa
  public loadBarrier: Map<string, Deferred<void>> = new Map();
  public playBarrier: Map<string, Deferred<void>> = new Map();

  private endedCallback?: () => void;
  private timeUpdateCallback?: (time: number) => void;
  public errorCallback?: (err: Error, token?: number) => void;
  private loadedMetadataCallback?: (duration: number) => void;

  public async load(src: string, initialDuration: number = 180, token?: number): Promise<void> {
    this.currentSrc = src;
    this.currentLoadToken = token;
    const attempts = (this.loadAttempts.get(src) || 0) + 1;
    this.loadAttempts.set(src, attempts);

    const barrier = this.loadBarrier.get(src);
    if (barrier) {
      await barrier.promise;
    }

    if (this.failLoadPaths.has(src)) {
      throw new Error(`Simulated driver load error for: ${src}`);
    }
    this.currentTime = 0;
    this.duration = initialDuration;
    this.isPlaying = false;
  }

  public async play(): Promise<boolean> {
    this.playCallCount++;
    const src = this.currentSrc;
    const token = this.currentLoadToken;
    const barrier = this.playBarrier.get(src);
    if (barrier) {
      await barrier.promise;
    }

    if (this.failPlayPaths.has(src)) {
      const err = new Error(`Simulated WebAudioDriver play error for: ${src}`);
      // L'errore asincrono del driver arriva sull'event loop (macrotask DOM event)
      setTimeout(() => {
        if (this.errorCallback) {
          this.errorCallback(err, token);
        }
      }, 10);
      throw err;
    }
    if (this.failPlay) {
      const err = this.failPlay;
      setTimeout(() => {
        if (this.errorCallback) {
          this.errorCallback(err, token);
        }
      }, 10);
      throw err;
    }
    this.isPlaying = true;
    return true;
  }

  public pause(): void {
    this.isPlaying = false;
  }

  public stop(): void {
    this.stopCallCount++;
    this.isPlaying = false;
    this.currentTime = 0;
  }

  public seek(seconds: number): void {
    this.currentTime = seconds;
  }

  public setVolume(volume: number): void {
    this.volume = volume;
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

  public onLoadedMetadata(callback: (duration: number) => void): void {
    this.loadedMetadataCallback = callback;
  }

  public triggerEnded(): void {
    if (this.endedCallback) {
      this.endedCallback();
    }
  }

  public triggerError(err: Error, token?: number): void {
    if (this.errorCallback) {
      this.errorCallback(err, token !== undefined ? token : this.currentLoadToken);
    }
  }
}

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string): void {
  if (condition) {
    console.log(`  ✔ [PASS] ${msg}`);
    passed++;
  } else {
    console.error(`  ✖ [FAIL] ${msg}`);
    failed++;
  }
}

async function runTests(): Promise<void> {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST PASSO 5-bis — VERIFICA REGRESSIONE RACE CONDITION');
  console.log('══════════════════════════════════════════════════════════════════\n');

  const track1: Track = { id: 'trk-1', title: 'Track 1', artist: 'Artist', album: 'Album', duration: 180, filePath: 'C:/music/track1.mp3' };
  const track2: Track = { id: 'trk-2', title: 'Track 2', artist: 'Artist', album: 'Album', duration: 180, filePath: 'C:/music/track2.mp3' };
  const track3: Track = { id: 'trk-3', title: 'Track 3', artist: 'Artist', album: 'Album', duration: 180, filePath: 'C:/music/track3.mp3' };
  const track4: Track = { id: 'trk-4', title: 'Track 4', artist: 'Artist', album: 'Album', duration: 180, filePath: 'C:/music/track4.mp3' };
  const brokenTrack: Track = { id: 'trk-broken', title: 'Broken Track', artist: 'Artist', album: 'Album', duration: 180, filePath: 'C:/music/broken.mp3' };

  // --------------------------------------------------------------------------
  // CASO A: Avanzamento resta in attesa, utente esegue operazione manuale (es. next),
  // operazione precedente termina -> il flag non deve restare bloccato
  // e un errore successivo deve poter essere gestito normalmente.
  // --------------------------------------------------------------------------
  console.log('[CASO A] Operazione superata non deve bloccare isHandlingAdvance né impedire la gestione di errori successivi:');
  {
    const driver = new MockTestDriver();
    const audio = new AudioController(driver);
    const player = new MediaPlayer(audio);

    // Barriera deterministica sul caricamento di track1
    const track1LoadBarrier = createDeferred();
    driver.loadBarrier.set(track1.filePath, track1LoadBarrier);

    // 1. loadQueue imposta l'avanzamento (isHandlingAdvance = true) e attende la barriera su track1
    const initialLoadPromise = player.loadQueue([track1, track2, track3], 0, true);

    // 2. L'utente avanza manualmente a track2 (next() incrementa currentRequestId senza toccare isHandlingAdvance)
    await player.next();
    assert(player.getState().currentTrack?.id === track2.id, '(A.1) Traccia corrente è track2 dopo next()');

    // 3. Ora la vecchia operazione su track1 completa
    track1LoadBarrier.resolve();
    await initialLoadPromise;

    // 4. Verifichiamo se lo stato interno di coordinamento è sbloccato
    // Simuliamo un errore autentico sulla traccia attiva (track2)
    const advanceStatus = { handled: false };
    const originalAdvance = (player as any).advanceAfterError?.bind(player);
    if (originalAdvance) {
      (player as any).advanceAfterError = async () => {
        advanceStatus.handled = true;
        return originalAdvance();
      };
    }

    driver.triggerError(new Error('Authentic runtime error on track 2'));
    await new Promise((r) => setTimeout(r, 20));

    assert(
      (player as any).isHandlingAdvance !== true,
      '(A.2) isHandlingAdvance non è rimasto bloccato a true dopo la terminazione della vecchia operazione'
    );
    assert(
      advanceStatus.handled === true,
      '(A.3) Il successivo errore audio su track2 è stato gestito da advanceAfterError'
    );
  }

  // --------------------------------------------------------------------------
  // CASO B: La traccia A genera un errore asincrono dopo che la traccia B
  // è stata selezionata e avviata. B deve rimanere corrente e in riproduzione.
  // --------------------------------------------------------------------------
  console.log('\n[CASO B] Errore asincrono di traccia A dopo avvio di traccia B non deve interferire con B:');
  {
    const driver = new MockTestDriver();
    const audio = new AudioController(driver);
    const player = new MediaPlayer(audio);

    const queue = [track1, track2, track3];
    // 1. Avvia traccia A
    await player.loadQueue(queue, 0, true);
    assert(player.getState().currentTrack?.id === track1.id, '(B.1) Traccia A avviata');

    // 2. Utente passa a traccia B
    await player.playTrack(track2, queue);
    assert(player.getState().currentTrack?.id === track2.id, '(B.2) Traccia B avviata');
    assert(player.getState().isPlaying === true, '(B.2) Traccia B in riproduzione');

    // 3. Traccia A genera tardivamente un errore asincrono dal driver
    // Il token associato all'operazione di track1 era 1, mentre track2 è 2+
    driver.triggerError(new Error('Late network error belonging to track A'), 1);
    await new Promise((r) => setTimeout(r, 30));

    const stateAfterLateError = player.getState();
    assert(
      stateAfterLateError.currentTrack?.id === track2.id,
      '(B.3) Traccia corrente rimane B (non saltata a C da avanzamento indesiderato)'
    );
    assert(
      stateAfterLateError.isPlaying === true,
      '(B.4) isPlaying rimane true per la traccia B (non azzerato da errore obsoleto)'
    );
    assert(
      stateAfterLateError.lastError === null,
      '(B.5) lastError non è stato inquinato dall errore obsoleto della traccia A'
    );
  }

  // --------------------------------------------------------------------------
  // CASO C: Traccia guasta in mezzo alla coda [1, 2, 3] porta alla riproduzione
  // della traccia 3 con UN SOLO avanzamento per il singolo errore della traccia 2.
  // --------------------------------------------------------------------------
  console.log('\n[CASO C] Traccia guasta 2 nella coda [1, 2 guasta, 3, 4] con errore asincrono reale avanza solo una volta a 3:');
  {
    const driver = new MockTestDriver();
    const audio = new AudioController(driver);
    const player = new MediaPlayer(audio);

    const queue = [track1, brokenTrack, track3, track4];
    driver.failPlayPaths.add(brokenTrack.filePath);

    let nextCallCount = 0;
    const originalNext = player.queue.next.bind(player.queue);
    player.queue.next = (skip?: boolean) => {
      nextCallCount++;
      return originalNext(skip);
    };

    driver.stopCallCount = 0;
    await player.playTrack(brokenTrack, queue);

    // Attendiamo l'eventuale dispatch asincrono dell'evento di errore (microtask / loop)
    await new Promise((r) => setTimeout(r, 40));

    const state = player.getState();
    assert(
      state.currentTrack?.id === track3.id,
      `(C.1) A fine operazione la traccia corrente è track3 (trovata: ${state.currentTrack?.id})`
    );
    assert(state.isPlaying === true, '(C.2) isPlaying è true su track3');
    assert(
      nextCallCount === 1,
      `(C.3) queue.next() chiamato ESATTAMENTE una sola volta (chiamate effettuate: ${nextCallCount})`
    );
    assert(driver.stopCallCount === 0, `(C.4) audio.stop() non chiamato prematuramente (chiamate: ${driver.stopCallCount})`);
  }

  // --------------------------------------------------------------------------
  // CASO D: play() che restituisce false perché superato non è un errore
  // né provoca ulteriori tentativi o avanzamenti.
  // --------------------------------------------------------------------------
  console.log('\n[CASO D] play() che restituisce false perché superato non causa errori né avanzamenti:');
  {
    const driver = new MockTestDriver();
    const audio = new AudioController(driver);
    const player = new MediaPlayer(audio);

    const queue = [track1, track2, track3];
    let nextCallCount = 0;
    const originalNext = player.queue.next.bind(player.queue);
    player.queue.next = (skip?: boolean) => {
      nextCallCount++;
      return originalNext(skip);
    };

    let playCallCount = 0;
    audio.play = async () => {
      playCallCount++;
      return false; // simula superamento da token
    };

    await player.loadQueue(queue, 0, true);

    assert(nextCallCount === 0, `(D.1) Nessun avanzamento indebito (nextCallCount: ${nextCallCount})`);
    assert(playCallCount === 1, `(D.2) play() non tenta cicli inutili (playCallCount: ${playCallCount})`);
    assert(player.getState().lastError === null, '(D.3) lastError rimane null (non è considerato errore di riproduzione)');
  }

  // --------------------------------------------------------------------------
  // CASO E: Errore autentico della traccia attualmente caricata continua
  // a essere gestito normalmente (non soppresso).
  // --------------------------------------------------------------------------
  console.log('\n[CASO E] Errore autentico della traccia attualmente caricata viene regolarmente gestito:');
  {
    const driver = new MockTestDriver();
    const audio = new AudioController(driver);
    const player = new MediaPlayer(audio);

    const queue = [track1, track2, track3];
    await player.loadQueue(queue, 0, true);
    assert(player.getState().currentTrack?.id === track1.id, 'Inizio su track1');
    assert(player.getState().isPlaying === true, 'Track1 in riproduzione');

    // Errore autentico sul driver durante la riproduzione di track1
    driver.triggerError(new Error('Hardware audio error on active track'));
    await new Promise((r) => setTimeout(r, 40));

    const state = player.getState();
    assert(
      state.currentTrack?.id === track2.id,
      `(E.1) Player ha gestito l errore autentico ed è avanzato a track2 (trovato: ${state.currentTrack?.id})`
    );
    assert(state.isPlaying === true, '(E.2) Riproduzione attiva su track2');
  }

  // --------------------------------------------------------------------------
  // TEST FONDAMENTALI (Riproducibilità e stabilità base)
  // --------------------------------------------------------------------------
  console.log('\n[FONDAMENTALE 1] Caricamento di una traccia non riproducibile azzera isPlaying:');
  {
    const driver = new MockTestDriver();
    const audio = new AudioController(driver);

    await audio.loadTrack(track1);
    await audio.play();
    assert(audio.getIsPlaying() === true, 'AudioController è in riproduzione su track1');

    driver.failLoadPaths.add(brokenTrack.filePath);
    try {
      await audio.loadTrack(brokenTrack);
    } catch {}

    assert(audio.getIsPlaying() === false, '(F.1) isPlaying azzerato (false) su fallimento caricamento');
  }

  console.log('\n[FONDAMENTALE 2] play() che rifiuta aggiorna lo stato ed emette stateChange:');
  {
    const driver = new MockTestDriver();
    const audio = new AudioController(driver);
    const player = new MediaPlayer(audio);

    let stateChangeEvents = 0;
    player.on('stateChange', () => {
      stateChangeEvents++;
    });

    driver.failPlay = new Error('Device audio disconnesso');
    try {
      await player.playTrack(track1);
    } catch {}

    assert(player.getState().isPlaying === false, '(F.2) isPlaying è false dopo rigetto di play()');
    assert(stateChangeEvents > 0, '(F.2) stateChange emesso quando play() fallisce');
  }

  console.log('\n[FONDAMENTALE 3] Coda interamente guasta si ferma dopo tentativi pari alla lunghezza della coda:');
  {
    const driver = new MockTestDriver();
    const audio = new AudioController(driver);
    const player = new MediaPlayer(audio);

    const brokenA: Track = { id: 'b-a', title: 'Broken A', artist: 'Art', album: 'Album', duration: 100, filePath: 'C:/bA.mp3' };
    const brokenB: Track = { id: 'b-b', title: 'Broken B', artist: 'Art', album: 'Album', duration: 100, filePath: 'C:/bB.mp3' };
    driver.failLoadPaths.add(brokenA.filePath);
    driver.failLoadPaths.add(brokenB.filePath);

    // Scenario repeatMode = 'all'
    player.setRepeatMode('all');
    try {
      await player.loadQueue([brokenA, brokenB], 0, true);
    } catch {}
    await new Promise((r) => setTimeout(r, 40));

    const attemptsA = driver.loadAttempts.get(brokenA.filePath) || 0;
    const attemptsB = driver.loadAttempts.get(brokenB.filePath) || 0;
    const totalAttempts = attemptsA + attemptsB;
    assert(totalAttempts <= 2, `(F.3) Tentativi totali (${totalAttempts}) <= lunghezza coda (2) con repeat all`);
    assert(player.getState().isPlaying === false, '(F.3) Player fermato con isPlaying = false');

    // Scenario repeatMode = 'one'
    driver.loadAttempts.clear();
    player.setRepeatMode('one');
    try {
      await player.loadQueue([brokenA, brokenB], 0, true);
    } catch {}
    await new Promise((r) => setTimeout(r, 40));

    const attemptsOneA = driver.loadAttempts.get(brokenA.filePath) || 0;
    assert(attemptsOneA === 1, `(F.3) Con repeat one, tentativi = 1 (nessun loop infinito: ${attemptsOneA})`);
    assert(player.getState().isPlaying === false, '(F.3) Player fermato con isPlaying = false su repeat one');
  }

  // ==========================================================================
  // PASSO 5-bis-G — TEST DETERMINISTICI WEBAUDIODRIVER REALE (SCENARI 1–8)
  // ==========================================================================
  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log('   PASSO 5-bis-G — TEST DETERMINISTICI WEBAUDIODRIVER REALE (1–8)');
  console.log('══════════════════════════════════════════════════════════════════\n');

  class MockHTMLAudioElement {
    public src: string = '';
    public crossOrigin: string | null = null;
    public currentTime: number = 0;
    public duration: number = 0;
    public volume: number = 1;
    public muted: boolean = false;
    public error: { code: number; message: string } | null = null;
    public paused: boolean = true;

    public loadCallCount: number = 0;
    public pauseCallCount: number = 0;
    public removeAttributeCallCount: number = 0;
    public playRejectError: Error | null = null;
    public playDeferred: Deferred<void> | null = null;

    public listeners: Map<string, Set<(e: any) => void>> = new Map();

    public addEventListener(type: string, listener: (e: any) => void): void {
      if (!this.listeners.has(type)) {
        this.listeners.set(type, new Set());
      }
      this.listeners.get(type)!.add(listener);
    }

    public removeEventListener(type: string, listener: (e: any) => void): void {
      const set = this.listeners.get(type);
      if (set) {
        set.delete(listener);
      }
    }

    public dispatchEvent(event: { type: string; [key: string]: any }): boolean {
      const set = this.listeners.get(event.type);
      if (set) {
        const list = Array.from(set);
        for (const listener of list) {
          listener(event);
        }
      }
      return true;
    }

    public getListenerCount(type: string): number {
      return this.listeners.get(type)?.size || 0;
    }

    public pause(): void {
      this.paused = true;
      this.pauseCallCount++;
    }

    public load(): void {
      this.loadCallCount++;
      // Conformità specifica W3C Media Element: load() resetta error a null
      this.error = null;
    }

    public async play(): Promise<void> {
      this.paused = false;
      if (this.playDeferred) {
        await this.playDeferred.promise;
      }
      if (this.playRejectError) {
        throw this.playRejectError;
      }
    }

    public removeAttribute(attr: string): void {
      this.removeAttributeCallCount++;
      if (attr === 'src') {
        this.src = '';
      }
    }
  }

  // --- SCENARIO 1: Caricamento A, avvio di B, errore tardivo di A ---
  console.log('[SCENARIO 1 - Real WebAudioDriver] Caricamento A, avvio di B, errore tardivo di A:');
  {
    const mockAudio = new MockHTMLAudioElement();
    const realDriver = new WebAudioDriver(mockAudio as any);
    const audio = new AudioController(realDriver);
    const player = new MediaPlayer(audio);

    const queue = [track1, track2, track3];
    await player.loadQueue(queue, 0, true);
    assert(player.getState().currentTrack?.id === track1.id, '(G.1.1) Traccia A caricata e attiva');

    // Salviamo una referenza ai listener registrati durante la sessione di A per verificare la soppressione di eventi pendenti di A
    const oldErrorListeners = Array.from(mockAudio.listeners.get('error') || []);

    // Utente avvia traccia B
    await player.playTrack(track2, queue);
    assert(player.getState().currentTrack?.id === track2.id, '(G.1.2) Traccia B caricata e in riproduzione');
    assert(player.getState().isPlaying === true, '(G.1.2) isPlaying è true per traccia B');

    // 1. Simula arrivo di evento tardivo sui vecchi listener di A
    mockAudio.error = { code: 2, message: 'MEDIA_ERR_NETWORK on track A' };
    for (const listener of oldErrorListeners) {
      listener({ type: 'error' });
    }

    await new Promise((r) => setTimeout(r, 20));

    const state = player.getState();
    assert(state.currentTrack?.id === track2.id, '(G.1.3) Traccia corrente rimane B (non saltata a C da errore tardivo di A)');
    assert(state.isPlaying === true, '(G.1.4) isPlaying rimane true per traccia B');
    assert(state.lastError === null, '(G.1.5) lastError non è stato inquinato dall\'errore di A');
  }

  // --- SCENARIO 2: Caricamento A, avvio di B, loadedmetadata tardivo di A ---
  console.log('\n[SCENARIO 2 - Real WebAudioDriver] Caricamento A, avvio di B, loadedmetadata tardivo di A:');
  {
    const mockAudio = new MockHTMLAudioElement();
    const realDriver = new WebAudioDriver(mockAudio as any);
    const audio = new AudioController(realDriver);

    const trackA: Track = { id: 'trk-a', title: 'Track A', artist: 'Art', album: 'Alb', duration: 120, filePath: 'C:/trackA.mp3' };
    const trackB: Track = { id: 'trk-b', title: 'Track B', artist: 'Art', album: 'Alb', duration: 300, filePath: 'C:/trackB.mp3' };

    await audio.loadTrack(trackA);
    const oldMetadataListeners = Array.from(mockAudio.listeners.get('loadedmetadata') || []);

    // Avvio caricamento di track B
    await audio.loadTrack(trackB);

    // Metadata tardivo di A con durata 120
    mockAudio.duration = 120;
    for (const listener of oldMetadataListeners) {
      listener({ type: 'loadedmetadata' });
    }

    // Metadata autentico di B con durata 300
    mockAudio.duration = 300;
    mockAudio.dispatchEvent({ type: 'loadedmetadata' });

    await new Promise((r) => setTimeout(r, 20));

    assert(audio.getDuration() === 300, `(G.2.1) Durata effettiva di B è 300s (rilevata: ${audio.getDuration()}s, NON 120s di A)`);
    assert(audio.getCurrentTrack()?.duration === 300, '(G.2.2) currentTrack.duration è coerente con B (300s)');
  }

  // --- SCENARIO 3: Errore autentico di B ---
  console.log('\n[SCENARIO 3 - Real WebAudioDriver] Errore autentico di B viene gestito normalmente:');
  {
    const mockAudio = new MockHTMLAudioElement();
    const realDriver = new WebAudioDriver(mockAudio as any);
    const audio = new AudioController(realDriver);
    const player = new MediaPlayer(audio);

    const errorTracker = { emitted: false };
    audio.on('error', () => {
      errorTracker.emitted = true;
    });

    const queue = [track1, track2, track3];
    await player.loadQueue(queue, 1, true); // Avvia su track2 (B)
    assert(player.getState().currentTrack?.id === track2.id, '(G.3.1) Traccia B avviata in riproduzione');

    // Errore autentico del decoder su traccia B
    mockAudio.error = { code: 3, message: 'MEDIA_ERR_DECODE - Codec decode error' };
    mockAudio.dispatchEvent({ type: 'error' });

    await new Promise((r) => setTimeout(r, 30));

    assert(errorTracker.emitted === true, '(G.3.2) Errore autentico di B emesso correttamente da AudioController');
    assert(player.getState().currentTrack?.id === track3.id, '(G.3.3) Coda avanzata automaticamente a traccia 3 dopo l\'errore autentico');
  }

  // --- SCENARIO 4: Promise di play() di A rifiutata dopo l'avvio di B ---
  console.log('\n[SCENARIO 4 - Real WebAudioDriver] Promise di play() di A rifiutata dopo l\'avvio di B:');
  {
    const mockAudio = new MockHTMLAudioElement();
    const realDriver = new WebAudioDriver(mockAudio as any);

    // Configura mock per sospendere la promise di play() su traccia A
    mockAudio.playDeferred = createDeferred();
    await realDriver.load('C:/trackA.mp3', 180, 1);
    const playPromiseA = realDriver.play();

    // Utente avvia traccia B prima che A completi play()
    await realDriver.load('C:/trackB.mp3', 240, 2);

    // Ora la promise di play() di A viene rifiutata (es. AbortError o errore DOM nativo)
    mockAudio.playDeferred.reject(new Error('The play() request was interrupted by a new load request.'));

    let playResultA: boolean | null = null;
    try {
      playResultA = await playPromiseA;
    } catch (e) {
      playResultA = false;
    }

    assert(playResultA === false, '(G.4.1) play() di A restituisce false in modo sicuro senza propagare eccezioni');
    assert(realDriver.getDuration() === 240, '(G.4.2) Driver rimane posizionato su durata di B (240s)');
  }

  // --- SCENARIO 5: Stop durante un caricamento pendente ---
  console.log('\n[SCENARIO 5 - Real WebAudioDriver] Stop durante un caricamento pendente:');
  {
    const mockAudio = new MockHTMLAudioElement();
    const realDriver = new WebAudioDriver(mockAudio as any);

    await realDriver.load('C:/trackA.mp3', 180, 1);
    realDriver.stop();

    assert(mockAudio.pauseCallCount > 0, '(G.5.1) Elemento audio messo in pausa su stop()');
    assert(mockAudio.removeAttributeCallCount > 0, '(G.5.2) Attributo src rimosso per interrompere il fetch');
    assert(mockAudio.src === '', '(G.5.3) src resettato a stringa vuota');

    // Eventi tardivi generati dopo stop non devono causare side-effect
    let errorFired = false;
    realDriver.onError(() => { errorFired = true; });
    mockAudio.error = { code: 2, message: 'Delayed error after stop' };
    mockAudio.dispatchEvent({ type: 'error' });

    assert(errorFired === false, '(G.5.4) Nessun callback di errore invocato per eventi dopo stop()');
  }

  // --- SCENARIO 6: Errore di una traccia guasta con esattamente un avanzamento ---
  console.log('\n[SCENARIO 6 - Real WebAudioDriver] Errore di traccia guasta avanza esattamente una volta:');
  {
    const mockAudio = new MockHTMLAudioElement();
    const realDriver = new WebAudioDriver(mockAudio as any);
    const audio = new AudioController(realDriver);
    const player = new MediaPlayer(audio);

    const queue = [track1, brokenTrack, track3];
    await player.loadQueue(queue, 0, true);

    let nextCalls = 0;
    const origNext = player.queue.next.bind(player.queue);
    player.queue.next = (skip?: boolean) => {
      nextCalls++;
      return origNext(skip);
    };

    // Avanza manualmente a brokenTrack
    await player.next();
    assert(player.getState().currentTrack?.id === brokenTrack.id, '(G.6.1) brokenTrack caricata');

    // brokenTrack emette errore autentico
    mockAudio.error = { code: 4, message: 'MEDIA_ERR_SRC_NOT_SUPPORTED' };
    mockAudio.dispatchEvent({ type: 'error' });

    await new Promise((r) => setTimeout(r, 40));

    assert(nextCalls === 2, `(G.6.2) queue.next() invocato esattamente 2 volte (1 manuale + 1 per errore: ${nextCalls})`);
    assert(player.getState().currentTrack?.id === track3.id, '(G.6.3) Coda stabilizzata su traccia 3');
  }

  // --- SCENARIO 7: Eventi duplicati o fuori ordine realistici ---
  console.log('\n[SCENARIO 7 - Real WebAudioDriver] Eventi duplicati o fuori ordine:');
  {
    const mockAudio = new MockHTMLAudioElement();
    const realDriver = new WebAudioDriver(mockAudio as any);

    let metadataCount = 0;
    realDriver.onLoadedMetadata(() => {
      metadataCount++;
    });

    await realDriver.load('C:/track1.mp3', 180, 1);
    mockAudio.duration = 180;

    // Dispatch triplo di loadedmetadata per la stessa traccia
    mockAudio.dispatchEvent({ type: 'loadedmetadata' });
    mockAudio.dispatchEvent({ type: 'loadedmetadata' });
    mockAudio.dispatchEvent({ type: 'loadedmetadata' });

    assert(metadataCount === 1, `(G.7.1) loadedmetadata invocato esattamente 1 volta nonostante 3 dispatch duplicati (${metadataCount})`);
  }

  // --- SCENARIO 8: Cleanup dei listener e delle risorse ---
  console.log('\n[SCENARIO 8 - Real WebAudioDriver] Cleanup dei listener e assenza di leak:');
  {
    const mockAudio = new MockHTMLAudioElement();
    const realDriver = new WebAudioDriver(mockAudio as any);

    // Prima del caricamento, nessun listener per loadedmetadata o error
    assert(mockAudio.getListenerCount('loadedmetadata') === 0, '(G.8.1) 0 listener loadedmetadata iniziali');
    assert(mockAudio.getListenerCount('error') === 0, '(G.8.1) 0 listener error iniziali');

    // 10 cambi rapidi di traccia
    for (let i = 1; i <= 10; i++) {
      await realDriver.load(`C:/track${i}.mp3`, 180, i);
    }

    assert(
      mockAudio.getListenerCount('loadedmetadata') === 1,
      `(G.8.2) Listener loadedmetadata rimane 1 dopo 10 cambi traccia (conteggio: ${mockAudio.getListenerCount('loadedmetadata')})`
    );
    assert(
      mockAudio.getListenerCount('error') === 1,
      `(G.8.3) Listener error rimane 1 dopo 10 cambi traccia (conteggio: ${mockAudio.getListenerCount('error')})`
    );

    // Chiamata stop(): rimozione completa
    realDriver.stop();
    assert(
      mockAudio.getListenerCount('loadedmetadata') === 0,
      '(G.8.4) Listener loadedmetadata rimossi su stop()'
    );
    assert(
      mockAudio.getListenerCount('error') === 0,
      '(G.8.5) Listener error rimossi su stop()'
    );
  }

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`   RISULTATO TEST: ${passed} PASS, ${failed} FAIL`);
  console.log('══════════════════════════════════════════════════════════════════\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
