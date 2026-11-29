import { AudioController, IAudioDriver } from './AudioController.js';
import { WebAudioDriver } from './WebAudioDriver.js';
import { MediaPlayer } from './MediaPlayer.js';
import { Track } from './types.js';

async function runRaceConditionTests() {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST DI VERIFICA RACE CONDITION, ABORTERROR E OPERATION TOKEN');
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

  const trackA: Track = {
    id: 'trk-A',
    title: 'Track A',
    artist: 'Artist A',
    album: 'Album A',
    duration: 180,
    filePath: 'C:/Music/trackA.mp3',
  };

  const trackB: Track = {
    id: 'trk-B',
    title: 'Track B',
    artist: 'Artist B',
    album: 'Album B',
    duration: 200,
    filePath: 'C:/Music/trackB.mp3',
  };

  // =================================================================
  // TEST 1: AbortError in WebAudioDriver.play() restituisce false senza lanciare eccezioni
  // =================================================================
  console.log('[TEST 1] WebAudioDriver: gestione AbortError');
  {
    const mockAudioElement = {
      volume: 1.0,
      currentTime: 0,
      duration: 180,
      src: '',
      addEventListener: () => {},
      load: () => {},
      play: async () => {
        const abortErr = new Error('The play() request was interrupted by a new load request.');
        abortErr.name = 'AbortError';
        throw abortErr;
      },
      pause: () => {},
    };

    (globalThis as any).window = {
      dispatchEvent: () => {},
    };

    const driver = new WebAudioDriver(mockAudioElement as any);
    const result = await driver.play();
    assert(result === false, 'driver.play() restituisce false su AbortError');
  }

  // =================================================================
  // TEST 2: Errore reale (non AbortError) viene regolarmente rilanciato
  // =================================================================
  console.log('\n[TEST 2] WebAudioDriver: propagazione errori reali (es. NotAllowedError)');
  {
    const notAllowedErr = new Error('play() failed because the user didn\'t interact with the document first.');
    notAllowedErr.name = 'NotAllowedError';

    const mockAudioElement = {
      volume: 1.0,
      currentTime: 0,
      duration: 180,
      src: '',
      addEventListener: () => {},
      load: () => {},
      play: async () => {
        throw notAllowedErr;
      },
      pause: () => {},
    };

    let errorCallbackReceived: Error | null = null;
    const driver = new WebAudioDriver(mockAudioElement as any);
    driver.onError((err) => {
      errorCallbackReceived = err;
    });

    let threwError = false;
    try {
      await driver.play();
    } catch (e: any) {
      threwError = true;
      assert(e.name === 'NotAllowedError', 'Eccezione NotAllowedError rilanciata intatta');
    }
    assert(threwError, 'driver.play() non sopprime errori diversi da AbortError');
    assert(errorCallbackReceived !== null, 'onError callback notificato per errore reale');
  }

  // =================================================================
  // TEST 3: AudioController: AbortError non imposta isPlaying=true e non emette 'play'
  // =================================================================
  console.log('\n[TEST 3] AudioController: AbortError non altera lo stato isPlaying');
  {
    const abortingDriver: IAudioDriver = {
      load: () => {},
      play: async () => false, // simula AbortError
      pause: () => {},
      stop: () => {},
      seek: () => {},
      setVolume: () => {},
      getCurrentTime: () => 0,
      getDuration: () => 180,
      onEnded: () => {},
      onTimeUpdate: () => {},
      onError: () => {},
    };

    const controller = new AudioController(abortingDriver);
    let playEmitted = false;
    controller.on('play', () => {
      playEmitted = true;
    });

    await controller.loadTrack(trackA);
    const started = await controller.play();

    assert(started === false, 'controller.play() restituisce false su avvio abortito');
    assert(controller.getIsPlaying() === false, 'controller.isPlaying rimane false');
    assert(!playEmitted, 'Nessun evento play emesso per riproduzione abortita');
  }

  // =================================================================
  // TEST 4: Race Condition: Avvio traccia A interrotto da caricamento traccia B
  // =================================================================
  console.log('\n[TEST 4] AudioController: Passaggio rapido da traccia A a traccia B');
  {
    let resolvePlayA: ((val: boolean) => void) | null = null;

    const delayedDriver: IAudioDriver = {
      load: () => {},
      play: () => {
        return new Promise<boolean>((resolve) => {
          resolvePlayA = resolve;
        });
      },
      pause: () => {},
      stop: () => {},
      seek: () => {},
      setVolume: () => {},
      getCurrentTime: () => 0,
      getDuration: () => 180,
      onEnded: () => {},
      onTimeUpdate: () => {},
      onError: () => {},
    };

    const controller = new AudioController(delayedDriver);
    const playEvents: string[] = [];
    controller.on('play', (t: Track) => {
      playEvents.push(t.id);
    });

    // 1. Avvia A (la promise di play resta in attesa)
    await controller.loadTrack(trackA);
    const playPromiseA = controller.play();

    // 2. Subito dopo, prima che A si risolva, l'utente carica B
    await controller.loadTrack(trackB);

    // 3. Risolvi la promise di A (anche se simulasse true)
    if (resolvePlayA) {
      (resolvePlayA as any)(true);
    }
    const resultA = await playPromiseA;

    assert(resultA === false, 'Chiamata obsoleta di play() su traccia A neutralizzata da operationToken (ritorna false)');
    assert(controller.getIsPlaying() === false, 'Traccia A non attiva isPlaying dopo il passaggio a B');
    assert(playEvents.length === 0, 'Nessun evento play emesso per la traccia A ormai superata');
  }

  // =================================================================
  // TEST 5: Race Condition: Click rapido Play seguito da Pause sullo stesso brano
  // =================================================================
  console.log('\n[TEST 5] AudioController: Click rapido Play poi Pausa immediata');
  {
    let resolvePlay: ((val: boolean) => void) | null = null;

    const delayedDriver: IAudioDriver = {
      load: () => {},
      play: () => {
        return new Promise<boolean>((resolve) => {
          resolvePlay = resolve;
        });
      },
      pause: () => {},
      stop: () => {},
      seek: () => {},
      setVolume: () => {},
      getCurrentTime: () => 0,
      getDuration: () => 180,
      onEnded: () => {},
      onTimeUpdate: () => {},
      onError: () => {},
    };

    const controller = new AudioController(delayedDriver);
    let playEmitted = false;
    let pauseEmitted = false;
    controller.on('play', () => { playEmitted = true; });
    controller.on('pause', () => { pauseEmitted = true; });

    await controller.loadTrack(trackA);
    // Avvia play
    const playPromise = controller.play();

    // Utente mette subito in pausa prima del termine di play
    controller.pause();
    assert(controller.getIsPlaying() === false, 'isPlaying impostato immediatamente a false da pause()');
    assert(pauseEmitted, 'Evento pause emesso regolarmente');

    // Ora si completa la Promise di play ritardata
    if (resolvePlay) {
      (resolvePlay as any)(true);
    }
    const playResult = await playPromise;

    assert(playResult === false, 'play() ritardato restituisce false perché token invalidato da pause()');
    assert(controller.getIsPlaying() === false, 'isPlaying non viene sovrascritto a true dalla vecchia play()');
    assert(!playEmitted, 'Nessun evento play emesso a posteriori');
  }

  // =================================================================
  // TEST 6: MediaPlayer: avanzamento automatico (trackEnd) con errore o AbortError
  // =================================================================
  console.log('\n[TEST 6] MediaPlayer: avanzamento automatico trackEnd gestito senza Unhandled Rejection');
  {
    let unhandledTriggered = false;
    const onUnhandled = (reason: any) => {
      unhandledTriggered = true;
      console.error('[TEST 6] Catturata unhandledRejection imprevista:', reason);
    };
    process.on('unhandledRejection', onUnhandled);

    let warningsLogged: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: any[]) => {
      warningsLogged.push(args.join(' '));
    };

    try {
      let playCallCount = 0;
      const failingNextDriver: IAudioDriver = {
        load: () => {},
        play: async () => {
          playCallCount++;
          if (playCallCount > 1) {
            // La traccia successiva fallisce con un errore I/O reale
            const ioErr = new Error('Simulated IO read error on track B');
            ioErr.name = 'IOError';
            throw ioErr;
          }
          return true;
        },
        pause: () => {},
        stop: () => {},
        seek: () => {},
        setVolume: () => {},
        getCurrentTime: () => 0,
        getDuration: () => 180,
        onEnded: () => {},
        onTimeUpdate: () => {},
        onError: () => {},
      };

      const customAudioController = new AudioController(failingNextDriver);
      const player = new MediaPlayer(customAudioController);

      // Carica 2 tracce e avvia la prima
      await player.loadQueue([trackA, trackB], 0, true);
      assert(player.getState().currentTrack?.id === 'trk-A', 'Traccia iniziale A caricata in coda');

      // Simula evento trackEnd emesso dal driver al termine naturale della traccia A
      customAudioController.emit('trackEnd', trackA);

      // Attendi che la Promise asincrona di handleTrackEnd completi
      await new Promise<void>((r) => setTimeout(r, 60));

      assert(!unhandledTriggered, 'Nessun evento unhandledRejection generato al fallimento della traccia successiva');
      assert(
        warningsLogged.some((w) => w.includes("Errore durante l'avanzamento automatico")),
        'Errore reale registrato con console.warn esistente'
      );

      // Ora verifica che se l'errore è AbortError, viene ignorato senza warning
      warningsLogged = [];
      let abortCallCount = 0;
      const abortingNextDriver: IAudioDriver = {
        load: () => {},
        play: async () => {
          abortCallCount++;
          if (abortCallCount > 1) {
            const abortErr = new Error('The play() request was interrupted by a new load request.');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          return true;
        },
        pause: () => {},
        stop: () => {},
        seek: () => {},
        setVolume: () => {},
        getCurrentTime: () => 0,
        getDuration: () => 180,
        onEnded: () => {},
        onTimeUpdate: () => {},
        onError: () => {},
      };

      const customAudioControllerAbort = new AudioController(abortingNextDriver);
      const playerAbort = new MediaPlayer(customAudioControllerAbort);
      await playerAbort.loadQueue([trackA, trackB], 0, true);

      customAudioControllerAbort.emit('trackEnd', trackA);
      await new Promise<void>((r) => setTimeout(r, 60));

      assert(!unhandledTriggered, 'Nessun unhandledRejection con AbortError su trackEnd');
      assert(
        !warningsLogged.some((w) => w.includes("Errore durante l'avanzamento automatico")),
        'AbortError su trackEnd ignorato silenziosamente senza falsi allarmi nei warning'
      );
    } finally {
      process.off('unhandledRejection', onUnhandled);
      console.warn = origWarn;
    }
  }

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`  RISULTATO TEST RACE CONDITION: ${passedTests}/${totalTests} superati con successo!`);
  console.log('══════════════════════════════════════════════════════════════════\n');

  if (passedTests !== totalTests) {
    console.error(`✖ FALLITO: ${totalTests - passedTests} asserzioni non superate.`);
    process.exit(1);
  }
}

runRaceConditionTests().catch((err) => {
  console.error('Fatal error during runRaceConditionTests:', err);
  process.exit(1);
});
