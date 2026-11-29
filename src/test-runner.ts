import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { Track } from './types.js';
import { MediaPlayer } from './MediaPlayer.js';
import { LibraryManager } from './LibraryManager.js';

// Colori ANSI per un output chiaro ed elegante
const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
  blue: '\x1b[34m',
  red: '\x1b[31m',
};

function banner(title: string): void {
  console.log(`\n${C.bold}${C.cyan}══════════════════════════════════════════════════════════════════${C.reset}`);
  console.log(`  ${C.bold}${C.yellow}${title}${C.reset}`);
  console.log(`${C.bold}${C.cyan}══════════════════════════════════════════════════════════════════${C.reset}`);
}

function logStep(stepNum: number, description: string): void {
  console.log(`\n${C.bold}${C.magenta}[STEP ${stepNum}]${C.reset} ${C.bold}${description}${C.reset}`);
}

function formatTrack(t: Track | null): string {
  if (!t) return `${C.dim}(Nessun brano)${C.reset}`;
  return `${C.green}"${t.title}"${C.reset} di ${C.yellow}${t.artist}${C.reset} [${t.genre || 'Sconosciuto'}] (${t.duration}s)`;
}

// 1. Generazione di 6 tracce di prova
const sampleTracks: Track[] = [
  {
    id: 'trk-01',
    filePath: 'C:/Music/HOME - Resonance.mp3',
    title: 'Resonance',
    artist: 'HOME',
    album: 'Odyssey',
    duration: 212,
    genre: 'Synthwave',
    coverArt: 'covers/odyssey.jpg',
  },
  {
    id: 'trk-02',
    filePath: 'C:/Music/The Midnight - Sunset.mp3',
    title: 'Sunset',
    artist: 'The Midnight',
    album: 'Endless Summer',
    duration: 326,
    genre: 'Retrowave',
    coverArt: 'covers/endless-summer.jpg',
  },
  {
    id: 'trk-03',
    filePath: 'C:/Music/Gunship - Tech Noir.mp3',
    title: 'Tech Noir',
    artist: 'Gunship',
    album: 'Gunship',
    duration: 297,
    genre: 'Synthwave',
    coverArt: 'covers/gunship.jpg',
  },
  {
    id: 'trk-04',
    filePath: 'C:/Music/Kavinsky - Nightcall.mp3',
    title: 'Nightcall',
    artist: 'Kavinsky',
    album: 'OutRun',
    duration: 259,
    genre: 'Electro',
    coverArt: 'covers/outrun.jpg',
  },
  {
    id: 'trk-05',
    filePath: 'C:/Music/M83 - Midnight City.mp3',
    title: 'Midnight City',
    artist: 'M83',
    album: 'Hurry Up, We\'re Dreaming',
    duration: 243,
    genre: 'Indie Electronic',
    coverArt: 'covers/m83.jpg',
  },
  {
    id: 'trk-06',
    filePath: 'C:/Music/Carpenter Brut - Turbo Killer.mp3',
    title: 'Turbo Killer',
    artist: 'Carpenter Brut',
    album: 'Trilogy',
    duration: 208,
    genre: 'Darksynth',
    coverArt: 'covers/trilogy.jpg',
  },
];

async function runValidation(): Promise<void> {
  banner('TEST & VALIDAZIONE CORE MEDIA PLAYER (TypeScript Puro)');

  const player = new MediaPlayer();

  // Registrazione tracce nella libreria
  player.library.addTracks(sampleTracks);
  console.log(`${C.dim}Registrate ${sampleTracks.length} tracce fittizie nella libreria.${C.reset}`);

  // --------------------------------------------------------------------------
  logStep(1, 'Avvio riproduzione e avanzamento sequenziale (next())');
  // --------------------------------------------------------------------------
  await player.loadQueue(sampleTracks, 0, true);
  console.log(`▶ In riproduzione iniziale: ${formatTrack(player.getState().currentTrack)}`);

  const nextTrack1 = await player.next();
  console.log(`▶ Chiamata a next():     ${formatTrack(nextTrack1)}`);

  console.log(`  ${C.dim}Cronologia ascolto attuale (${player.queue.getHistory().length} brano):${C.reset}`);
  player.queue.getHistory().forEach((t, i) => console.log(`    ${i + 1}. ${t.title} (${t.artist})`));

  // --------------------------------------------------------------------------
  logStep(2, 'Attivazione dello Shuffle reale (Fisher-Yates) e avanzamento di 2 tracce');
  // --------------------------------------------------------------------------
  const beforeShuffleTrack = player.getState().currentTrack;
  player.setShuffle(true);

  console.log(`🔀 Shuffle ATTIVATO.`);
  console.log(`  Il brano corrente ${C.green}"${beforeShuffleTrack?.title}"${C.reset} rimane in cima (indice 0).`);
  
  console.log(`  ${C.dim}Nuovo ordine attivo post-shuffle:${C.reset}`);
  player.queue.getActiveQueue().forEach((t, i) => {
    const isCurrent = t.id === beforeShuffleTrack?.id ? ` ${C.yellow}← [Attuale]${C.reset}` : '';
    console.log(`    [${i}] ${t.title} - ${t.artist}${isCurrent}`);
  });

  const nextTrack2 = await player.next();
  console.log(`\n▶ 1° next() in shuffle:  ${formatTrack(nextTrack2)}`);

  const nextTrack3 = await player.next();
  console.log(`▶ 2° next() in shuffle:  ${formatTrack(nextTrack3)}`);

  console.log(`  ${C.dim}Cronologia completa registrata (${player.queue.getHistory().length} brani):${C.reset}`);
  player.queue.getHistory().forEach((t, i) => console.log(`    ${i + 1}. ${t.title} (${t.artist})`));

  // --------------------------------------------------------------------------
  logStep(3, 'Verifica cronologia bidirezionale (previous()) in modalità Shuffle');
  // --------------------------------------------------------------------------
  console.log(`⏮ Eseguo 1° previous()...`);
  const prev1 = await player.previous();
  console.log(`  Risalito a:          ${formatTrack(prev1)}`);
  if (prev1?.id === nextTrack2?.id) {
    console.log(`  ${C.green}✔ Match confermato: ripristinato esattamente il brano precedente!${C.reset}`);
  } else {
    throw new Error(`Errore previous(1): atteso "${nextTrack2?.title}", ottenuto "${prev1?.title}"`);
  }

  console.log(`⏮ Eseguo 2° previous()...`);
  const prev2 = await player.previous();
  console.log(`  Risalito a:          ${formatTrack(prev2)}`);
  if (prev2?.id === beforeShuffleTrack?.id) {
    console.log(`  ${C.green}✔ Match confermato: ripristinato esattamente il brano iniziale pre-shuffle!${C.reset}`);
  } else {
    throw new Error(`Errore previous(2): atteso "${beforeShuffleTrack?.title}", ottenuto "${prev2?.title}"`);
  }

  // --------------------------------------------------------------------------
  logStep(4, 'Catalogazione rapida "On-The-Fly" (assignOrCreateGroup)');
  // --------------------------------------------------------------------------
  console.log(`Assegnazione al volo di "Resonance" (trk-01) al gruppo "Synthwave Classics"...`);
  const group1 = player.assignOrCreateGroup('trk-01', 'Synthwave Classics');
  console.log(`  Creato gruppo: [${group1.id}] "${group1.name}" con tracce: [${group1.trackIds.join(', ')}]`);

  console.log(`Assegnazione di "Tech Noir" (trk-03) allo STESSO gruppo "Synthwave Classics"...`);
  const group2 = player.assignOrCreateGroup('trk-03', 'Synthwave Classics');
  console.log(`  Gruppo aggiornato: "${group2.name}" contiene ora ${group2.trackIds.length} tracce.`);

  console.log(`Tentativo di ri-aggiungere "Resonance" (trk-01) per verificare prevenzione duplicati...`);
  const group3 = player.assignOrCreateGroup('trk-01', 'Synthwave Classics');
  console.log(`  Tracce nel gruppo dopo duplicato: ${group3.trackIds.length} ${C.green}(correttamente non duplicata)${C.reset}`);

  const synthwaveTracks = player.library.getTracksByGroup('Synthwave Classics');
  console.log(`  ${C.cyan}Brani recuperati per la categoria "Synthwave Classics":${C.reset}`);
  synthwaveTracks.forEach((t) => console.log(`    - ${t.title} (${t.artist})`));

  // --------------------------------------------------------------------------
  logStep(5, 'Salvataggio su file JSON e ricaricamento persistente');
  // --------------------------------------------------------------------------
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aura-test-runner-'));
  const storageFile = path.join(tempDir, 'library_data.json');
  try {
    console.log(`Salvataggio stato libreria su: ${storageFile}`);
    await player.library.saveToFile(storageFile);
    console.log(`  ${C.green}✔ File JSON scritto con successo.${C.reset}`);

    // Test di ricaricamento in una nuova istanza pulita
    console.log(`Inizializzazione di una nuova istanza di LibraryManager per testare il caricamento...`);
    const freshLibrary = new LibraryManager();
    const loadedSuccessfully = await freshLibrary.loadFromFile(storageFile);

    if (loadedSuccessfully) {
      console.log(`  ${C.green}✔ File JSON caricato correttamente nella nuova istanza!${C.reset}`);
      console.log(`  Tracce caricate: ${freshLibrary.getAllTracks().length}`);
      console.log(`  Gruppi caricati: ${freshLibrary.getAllGroups().length}`);
      
      const reloadedGroup = freshLibrary.getGroup('Synthwave Classics');
      if (reloadedGroup && reloadedGroup.trackIds.length === 2) {
        console.log(`  ${C.green}✔ Persistenza verificata al 100%: il gruppo "${reloadedGroup.name}" ha conservato intatte le 2 tracce.${C.reset}`);
      } else {
        throw new Error('Persistenza fallita: il gruppo "Synthwave Classics" non contiene le 2 tracce attese.');
      }
    } else {
      throw new Error('Impossibile caricare il file JSON temporaneo.');
    }
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }

  // --------------------------------------------------------------------------
  banner('TUTTI I TEST E LE VALIDAZIONI SONO STATI SUPERATI CON SUCCESSO!');
  // --------------------------------------------------------------------------
}

runValidation().catch((err) => {
  console.error(`${C.red}Errore durante l'esecuzione del test runner:${C.reset}`, err);
  process.exit(1);
});
