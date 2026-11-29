import { LibraryManager } from './LibraryManager.js';
import { QueueManager } from './QueueManager.js';
import { MediaPlayer } from './MediaPlayer.js';
import { AudioController, MockAudioDriver } from './AudioController.js';
import { Track } from './types.js';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function makeTrack(id: string, title: string): Track {
  return {
    id,
    filePath: `D:/Music/${id}.mp3`,
    title,
    artist: 'Test Artist',
    album: 'Test Album',
    duration: 180,
  };
}

async function runLibraryMutationsTest(): Promise<void> {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST MUTAZIONI LIBRERIA, GRUPPI E CODA ATTIVA (STEP 3.3)');
  console.log('══════════════════════════════════════════════════════════════════\n');

  let passed = 0;
  let total = 0;

  function check(cond: boolean, label: string) {
    total++;
    assert(cond, label);
    passed++;
    console.log(`  ✔ [PASS] ${label}`);
  }

  // 1. Rimozione da gruppo lascia intatta la traccia in libreria e mantiene il gruppo vuoto
  {
    const lib = new LibraryManager();
    const t1 = makeTrack('t1', 'One');
    const t2 = makeTrack('t2', 'Two');
    lib.addTracks([t1, t2]);
    const grp = lib.assignOrCreateGroup('t1', 'Chill');

    const removed = lib.removeTrackFromGroup('t1', grp.name);
    check(removed === true, 'removeTrackFromGroup rimuove la traccia usando il nome gruppo');
    check(lib.getAllTracks().length === 2, 'La traccia resta presente in "Tutti i brani"');
    check(lib.getAllGroups().length === 1, 'Il gruppo con 0 tracce resta visibile (non auto-eliminato)');
    check(lib.getGroup('Chill')?.trackIds.length === 0, 'Il gruppo "Chill" ora contiene 0 tracce');
  }

  // 2. Rimozione dalla libreria pulisce gruppi/playlist mantenendo i gruppi vuoti
  {
    const lib = new LibraryManager();
    const t1 = makeTrack('t1', 'One');
    const t2 = makeTrack('t2', 'Two');
    lib.addTracks([t1, t2]);
    lib.assignOrCreateGroup('t1', 'SoloOne');
    lib.assignOrCreateGroup('t1', 'Mixed');
    lib.assignOrCreateGroup('t2', 'Mixed');
    const pl = lib.createPlaylist('Mix', ['t1', 't2']);

    const removed = lib.removeTrack('t1');
    check(removed === true, 'removeTrack elimina la traccia dalla libreria');
    check(lib.getAllTracks().length === 1 && lib.getTrack('t1') === undefined, 't1 assente da LibraryManager');
    check(lib.getGroup('SoloOne')?.trackIds.length === 0, 'Gruppo svuotato "SoloOne" preservato a 0 tracce');
    check(
      JSON.stringify(lib.getGroup('Mixed')?.trackIds) === JSON.stringify(['t2']),
      'Gruppo "Mixed" mantiene solo t2'
    );
    check(
      JSON.stringify(lib.getPlaylist(pl.id)?.trackIds) === JSON.stringify(['t2']),
      'Playlist ripulita dal riferimento a t1'
    );
  }

  // 3. Rimozione gruppo lascia intatte tutte le tracce in libreria
  {
    const lib = new LibraryManager();
    const t1 = makeTrack('t1', 'One');
    lib.addTracks([t1]);
    const grp = lib.assignOrCreateGroup('t1', 'TempGroup');

    const removedGrp = lib.removeGroup(grp.id);
    check(removedGrp === true, 'removeGroup elimina il gruppo richiesto');
    check(lib.getAllGroups().length === 0, 'Il gruppo non è più presente');
    check(lib.getAllTracks().length === 1, 'Le tracce restano intatte in "Tutti i brani"');
  }

  // 4. QueueManager & MediaPlayer: rimozione non attiva non interrompe, rimozione attiva transiziona o ferma
  {
    const driver = new MockAudioDriver();
    const controller = new AudioController(driver);
    const player = new MediaPlayer(controller);
    const t1 = makeTrack('t1', 'First');
    const t2 = makeTrack('t2', 'Second');
    const t3 = makeTrack('t3', 'Third');

    await player.loadQueue([t1, t2, t3], 0, true);
    check(player.getState().currentTrack?.id === 't1' && player.getState().isPlaying, 't1 in riproduzione');

    // Rimuovi t3 (non attiva): riproduzione su t1 continua senza stop
    await player.removeTracksFromQueue(['t3']);
    check(
      player.getState().currentTrack?.id === 't1' && player.getState().isPlaying,
      'Rimozione di brano non attivo (t3) non interrompe la riproduzione di t1'
    );
    check(player.queue.getActiveQueue().length === 2, 'Coda attiva ridotta a 2 tracce');

    // Rimuovi t1 (attiva in play): deve passare e avviare t2
    await player.removeTracksFromQueue(['t1']);
    check(
      player.getState().currentTrack?.id === 't2' && player.getState().isPlaying,
      'Rimozione della traccia attiva passa in modo pulito a t2 mantenendo isPlaying=true'
    );

    // Rimuovi ultima traccia t2: riproduzione si ferma pulitamente
    await player.removeTracksFromQueue(['t2']);
    check(
      player.getState().currentTrack === null && !player.getState().isPlaying,
      'Rimozione ultima traccia ferma il player con stato pulito'
    );
  }

  // 5. QueueManager.removeTracks in shuffle mantiene allineata historyStack e activeQueue
  {
    const qm = new QueueManager();
    const t1 = makeTrack('t1', 'First');
    const t2 = makeTrack('t2', 'Second');
    const t3 = makeTrack('t3', 'Third');
    qm.setQueue([t1, t2, t3], 0);
    qm.next(true); // current = t2, history = [t1]
    const res = qm.removeTracks(['t1', 't3']);
    check(res.removedCount === 2 && !res.removedCurrent, 'QueueManager.removeTracks rimuove t1 e t3 preservando t2');
    check(qm.getCurrentTrack()?.id === 't2' && qm.getHistory().length === 0, 'historyStack e currentIndex riallineati');
  }

  console.log(`\n══════════════════════════════════════════════════════════════════`);
  console.log(`  RISULTATO TEST MUTAZIONI LIBRERIA: ${passed}/${total} superati!`);
  console.log(`══════════════════════════════════════════════════════════════════\n`);
}

runLibraryMutationsTest().catch((err) => {
  console.error('✖ TEST MUTAZIONI FALLITO:', err);
  process.exit(1);
});
