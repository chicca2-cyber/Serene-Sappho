import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { FileScanner } from './FileScanner.js';
import { LibraryManager } from './LibraryManager.js';
import { Track } from './types.js';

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

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

async function runScannerTest(): Promise<void> {
  console.log(`\n${C.bold}${C.cyan}══════════════════════════════════════════════════════════════════${C.reset}`);
  console.log(`  ${C.bold}${C.yellow}TEST SCANSIONE FILE AUDIO LOCALI & METADATI ID3${C.reset}`);
  console.log(`${C.bold}${C.cyan}══════════════════════════════════════════════════════════════════${C.reset}`);

  // Percorso da CLI o cartella music temporanea isolata in os.tmpdir()
  const cliPath = process.argv[2];
  let tempSampleMusicDir: string | null = null;
  let targetFolder: string;

  if (cliPath) {
    targetFolder = path.resolve(cliPath);
  } else {
    tempSampleMusicDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aura-test-scanner-music-'));
    const wavBuf = Buffer.alloc(48);
    wavBuf.write('RIFF', 0);
    wavBuf.writeUInt32LE(40, 4);
    wavBuf.write('WAVE', 8);
    wavBuf.write('fmt ', 12);
    wavBuf.writeUInt32LE(16, 16);
    wavBuf.writeUInt16LE(1, 20);
    wavBuf.writeUInt16LE(1, 22);
    wavBuf.writeUInt32LE(8000, 24);
    wavBuf.writeUInt32LE(16000, 28);
    wavBuf.writeUInt16LE(2, 32);
    wavBuf.writeUInt16LE(16, 34);
    wavBuf.write('data', 36);
    wavBuf.writeUInt32LE(4, 40);
    await fs.promises.writeFile(path.join(tempSampleMusicDir, 'SampleArtist - SampleTrack.wav'), wavBuf);
    targetFolder = tempSampleMusicDir;
  }

  const tempOutDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aura-test-scanner-out-'));

  try {
    console.log(`\n📁 Cartella target: ${C.bold}${targetFolder}${C.reset}`);

    if (!fs.existsSync(targetFolder)) {
      console.error(`${C.red}✖ Errore: la cartella specificata non esiste:${C.reset} ${targetFolder}`);
      process.exit(1);
    }

    console.log(`🔍 Avvio scansione ricorsiva...`);
    const startTime = Date.now();

    const tracks: Track[] = await FileScanner.scanDirectory(targetFolder, {
      recursive: true,
      onProgress: (scanned, total, currentFile) => {
        process.stdout.write(`\r  ${C.dim}Indicizzazione: [${scanned}/${total}] ${currentFile.substring(0, 45).padEnd(45)}${C.reset}`);
      },
      onError: (file, err) => {
        console.warn(`\n  ${C.yellow}⚠ Avviso: impossibile analizzare ${file}: ${err.message}${C.reset}`);
      },
    });

    const scanElapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`\n\n${C.green}✔ Scansione completata in ${scanElapsed}s! Trovati ${tracks.length} brani audio.${C.reset}\n`);

    if (tracks.length === 0) {
      console.error(`${C.red}✖ Errore: nessun file audio compatibile trovato nella cartella target.${C.reset}`);
      process.exit(1);
    }

    // Visualizzazione prime 15 tracce formattate (o tutte se meno)
    console.log(`${C.bold}Elenco brani indicizzati:${C.reset}`);
    console.log(`${C.dim}${'─'.repeat(95)}${C.reset}`);
    console.log(
      `${C.bold}${'#'.padEnd(4)} ${'TITOLO'.padEnd(30)} ${'ARTISTA'.padEnd(24)} ${'DURATA'.padEnd(8)} ${'COVER'.padEnd(10)} ${'GENERE'}${C.reset}`
    );
    console.log(`${C.dim}${'─'.repeat(95)}${C.reset}`);

    let withCoverCount = 0;
    let totalDurationSec = 0;
    const genresFound = new Set<string>();

    tracks.forEach((t, index) => {
      totalDurationSec += t.duration;
      if (t.coverArt) withCoverCount++;
      if (t.genre) genresFound.add(t.genre);

      // Mostra le prime 20 tracce in dettaglio a console
      if (index < 20) {
        const idxStr = (index + 1).toString().padStart(2, '0');
        const titleStr = (t.title.length > 28 ? t.title.substring(0, 27) + '…' : t.title).padEnd(30);
        const artistStr = (t.artist.length > 22 ? t.artist.substring(0, 21) + '…' : t.artist).padEnd(24);
        const durationStr = formatDuration(t.duration).padEnd(8);
        const coverStr = t.coverArt ? `${C.green}✔ SI${C.reset}       ` : `${C.dim}― NO${C.reset}       `;
        const genreStr = t.genre || `${C.dim}N/D${C.reset}`;

        console.log(`${idxStr}   ${titleStr} ${artistStr} ${durationStr} ${coverStr} ${genreStr}`);
      }
    });

    if (tracks.length > 20) {
      console.log(`${C.dim}  ... e altre ${tracks.length - 20} tracce indicizzate nel database.${C.reset}`);
    }

    console.log(`${C.dim}${'─'.repeat(95)}${C.reset}`);

    // Statistiche
    console.log(`\n${C.bold}Riepilogo Libreria:${C.reset}`);
    console.log(`  • Totale brani:        ${C.cyan}${tracks.length}${C.reset}`);
    console.log(`  • Durata complessiva:  ${C.cyan}${formatDuration(totalDurationSec)} (${Math.round(totalDurationSec / 3600)} ore)${C.reset}`);
    console.log(`  • Con copertina:       ${C.cyan}${withCoverCount} su ${tracks.length}${C.reset}`);
    console.log(`  • Generi rilevati:     ${C.cyan}${genresFound.size > 0 ? Array.from(genresFound).join(', ') : 'N/D'}${C.reset}`);

    // Popolamento e persistenza su LibraryManager
    console.log(`\n💾 Salvataggio libreria in ${C.yellow}library_data.json${C.reset} (in os.tmpdir())...`);
    const library = new LibraryManager();
    library.addTracks(tracks);

    // Raggruppa automaticamente per genere o crea un gruppo d'esempio
    let autoGroupCount = 0;
    for (const t of tracks) {
      if (t.genre) {
        library.assignOrCreateGroup(t.id, t.genre);
        autoGroupCount++;
      }
    }
    console.log(`  • Assegnate automaticamente ${autoGroupCount} associazioni a gruppi per genere.`);

    const savePath = path.join(tempOutDir, 'library_data.json');
    await library.saveToFile(savePath);
    console.log(`  ${C.green}✔ File salvato con successo in: ${savePath}! Dimensioni: ${(fs.statSync(savePath).size / 1024).toFixed(1)} KB${C.reset}`);

    console.log(`\n${C.bold}${C.cyan}══════════════════════════════════════════════════════════════════${C.reset}`);
    console.log(`  ${C.bold}${C.green}SCANSIONE E PERSISTENZA COMPLETATE CON SUCCESSO!${C.reset}`);
    console.log(`${C.bold}${C.cyan}══════════════════════════════════════════════════════════════════\n${C.reset}`);
  } finally {
    await fs.promises.rm(tempOutDir, { recursive: true, force: true });
    if (tempSampleMusicDir) {
      await fs.promises.rm(tempSampleMusicDir, { recursive: true, force: true });
    }
  }
}

runScannerTest().catch((err) => {
  console.error(`${C.red}Errore imprevisto durante il test dello scanner:${C.reset}`, err);
  process.exit(1);
});
