import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  isPathInside,
  getContentType,
  parseByteRange,
  extractTargetPathFromUrl,
  authorizeMediaPath,
  authorizeCoverPath,
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_COVER_EXTENSIONS,
} from '../electron/mediaProtocol.js';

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

async function runPasso3Tests(): Promise<void> {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST PASSO 3 — MEDIA PROTOCOL FAIL-CLOSED & SECURITY HARDENING');
  console.log('══════════════════════════════════════════════════════════════════\n');

  const testTempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aura-passo3-test-'));
  const authorizedDir = path.join(testTempDir, 'authorized');
  const unauthorizedDir = path.join(testTempDir, 'unauthorized');
  const coversDir = path.join(testTempDir, 'covers');

  await fs.promises.mkdir(authorizedDir, { recursive: true });
  await fs.promises.mkdir(unauthorizedDir, { recursive: true });
  await fs.promises.mkdir(coversDir, { recursive: true });

  const canonicalAuthDir = await fs.promises.realpath(authorizedDir);
  const canonicalUnauthDir = await fs.promises.realpath(unauthorizedDir);
  const canonicalCoversDir = await fs.promises.realpath(coversDir);

  // File di test reali
  const validSongPath = path.join(canonicalAuthDir, 'valid_song.mp3');
  const validFlacPath = path.join(canonicalAuthDir, 'valid_song.flac');
  const validWavPath = path.join(canonicalAuthDir, 'valid_song.wav');
  const validAacPath = path.join(canonicalAuthDir, 'valid_song.aac');
  const wmaSongPath = path.join(canonicalAuthDir, 'obsolete.wma');
  const invalidExtSongPath = path.join(canonicalAuthDir, 'script.exe');
  const textFilePath = path.join(canonicalAuthDir, 'document.txt');
  const imageInAuthDir = path.join(canonicalAuthDir, 'album_art.jpg');
  const outsideSongPath = path.join(canonicalUnauthDir, 'secret_track.mp3');
  const coverFilePath = path.join(canonicalCoversDir, 'cover_art.jpg');
  const coverAudioPath = path.join(canonicalCoversDir, 'fake_cover.mp3');
  const invalidCoverPath = path.join(canonicalCoversDir, 'evil.html');

  await fs.promises.writeFile(validSongPath, 'MOCK_AUDIO_MP3');
  await fs.promises.writeFile(validFlacPath, 'MOCK_AUDIO_FLAC');
  await fs.promises.writeFile(validWavPath, 'MOCK_AUDIO_WAV');
  await fs.promises.writeFile(validAacPath, 'MOCK_AUDIO_AAC');
  await fs.promises.writeFile(wmaSongPath, 'MOCK_AUDIO_WMA');
  await fs.promises.writeFile(invalidExtSongPath, 'MOCK_EXE');
  await fs.promises.writeFile(textFilePath, 'MOCK_TEXT');
  await fs.promises.writeFile(imageInAuthDir, 'MOCK_IMAGE_JPEG');
  await fs.promises.writeFile(outsideSongPath, 'MOCK_OUTSIDE_AUDIO');
  await fs.promises.writeFile(coverFilePath, 'MOCK_COVER_JPEG');
  await fs.promises.writeFile(coverAudioPath, 'MOCK_COVER_AUDIO');
  await fs.promises.writeFile(invalidCoverPath, '<html>malicious</html>');

  // Test symlink/junction per copertina verso l'esterno (se il filesystem / OS lo consente)
  const symlinkCoverName = 'symlink_outside_cover.jpg';
  const symlinkCoverPath = path.join(canonicalCoversDir, symlinkCoverName);
  let symlinkCreated = false;
  try {
    // Punta a un file esterno a coversDir
    await fs.promises.symlink(imageInAuthDir, symlinkCoverPath, 'file');
    symlinkCreated = true;
  } catch (e: any) {
    console.log(`  [INFO] Creazione symlink non permessa (${e?.code || e?.message}), test symlink reale saltato.`);
  }

  try {
    // --------------------------------------------------------------------------
    // 1. isPathInside
    // --------------------------------------------------------------------------
    console.log('[TEST 1] isPathInside - Confinamento e Path Traversal:');
    assert(isPathInside(canonicalAuthDir, validSongPath), 'File interno alla cartella autorizzata viene accettato');
    assert(
      isPathInside(canonicalAuthDir.toUpperCase(), validSongPath.toLowerCase()),
      'Case-insensitivity Windows: maiuscole/minuscole diverse vengono riconosciute interne'
    );
    assert(!isPathInside(canonicalAuthDir, outsideSongPath), 'File esterno alla cartella autorizzata viene rifiutato');
    assert(
      !isPathInside(canonicalAuthDir, path.join(canonicalAuthDir, '..', 'unauthorized', 'secret_track.mp3')),
      'Path traversal con ../ che esce dalla cartella viene bloccato'
    );
    assert(!isPathInside(canonicalAuthDir, 'C:\\Windows\\System32\\calc.exe'), 'File di sistema viene rifiutato');
    assert(!isPathInside(canonicalAuthDir, '\\\\server\\share\\audio.mp3'), 'Percorso UNC viene rifiutato');

    // --------------------------------------------------------------------------
    // 2. parseByteRange
    // --------------------------------------------------------------------------
    console.log('\n[TEST 2] parseByteRange - Header HTTP Range (RFC 9110):');
    const range1 = parseByteRange('bytes=0-499', 1000);
    assert(typeof range1 === 'object' && range1.start === 0 && range1.end === 499, 'Range esplicito 0-499 valido');
    const range2 = parseByteRange('bytes=500-', 1000);
    assert(typeof range2 === 'object' && range2.start === 500 && range2.end === 999, 'Range aperto 500- valido');
    const range3 = parseByteRange('bytes=-200', 1000);
    assert(typeof range3 === 'object' && range3.start === 800 && range3.end === 999, 'Suffix range -200 valido');
    assert(parseByteRange('invalid', 1000) === 'invalid', 'Stringa malformata non bytes= produce invalid');
    assert(parseByteRange('bytes=', 1000) === 'invalid', 'Header bytes= senza valori produce invalid');
    assert(parseByteRange('bytes=500-200', 1000) === 'invalid', 'start > end produce invalid');
    assert(parseByteRange('bytes=1000-1500', 1000) === 'invalid', 'start >= fileSize produce invalid');
    assert(parseByteRange('bytes=0-100', 0) === 'invalid', 'fileSize <= 0 produce invalid');

    // --------------------------------------------------------------------------
    // 3. MIME types e rimozione .wma
    // --------------------------------------------------------------------------
    console.log('\n[TEST 3] MIME Types e Whitelist Audio / Cover:');
    assert(getContentType('.aac') === 'audio/aac', 'MIME type per .aac è audio/aac (NON audio/mp4)');
    assert(getContentType('.flac') === 'audio/flac', 'MIME type per .flac è audio/flac');
    assert(getContentType('.wav') === 'audio/wav', 'MIME type per .wav è audio/wav');
    assert(getContentType('.mp3') === 'audio/mpeg', 'MIME type per .mp3 è audio/mpeg');
    assert(getContentType('.m4a') === 'audio/mp4', 'MIME type per .m4a è audio/mp4');
    assert(getContentType('.ogg') === 'audio/ogg', 'MIME type per .ogg è audio/ogg');
    assert(getContentType('.opus') === 'audio/ogg', 'MIME type per .opus è audio/ogg');
    assert(getContentType('.webm') === 'audio/webm', 'MIME type per .webm è audio/webm');
    assert(getContentType('.png') === 'image/png', 'MIME type per .png è image/png');
    assert(getContentType('.jpg') === 'image/jpeg', 'MIME type per .jpg è image/jpeg');
    assert(getContentType('.webp') === 'image/webp', 'MIME type per .webp è image/webp');

    // Separazione estensioni audio vs cover
    assert(
      typeof ALLOWED_AUDIO_EXTENSIONS !== 'undefined' && !ALLOWED_AUDIO_EXTENSIONS.has('.wma'),
      '.wma è ESCLUSO da ALLOWED_AUDIO_EXTENSIONS'
    );
    assert(
      typeof ALLOWED_AUDIO_EXTENSIONS !== 'undefined' && !ALLOWED_AUDIO_EXTENSIONS.has('.jpg'),
      'Le immagini (.jpg) sono ESCLUSE da ALLOWED_AUDIO_EXTENSIONS'
    );
    assert(
      typeof ALLOWED_COVER_EXTENSIONS !== 'undefined' && !ALLOWED_COVER_EXTENSIONS.has('.mp3'),
      'I file audio (.mp3) sono ESCLUSI da ALLOWED_COVER_EXTENSIONS'
    );
    assert(
      typeof ALLOWED_COVER_EXTENSIONS !== 'undefined' && ALLOWED_COVER_EXTENSIONS.has('.jpg'),
      '.jpg è presente in ALLOWED_COVER_EXTENSIONS'
    );

    // --------------------------------------------------------------------------
    // 4. extractTargetPathFromUrl & Validazione Query
    // --------------------------------------------------------------------------
    console.log('\n[TEST 4] extractTargetPathFromUrl & Validazione Query:');
    assert(
      extractTargetPathFromUrl('media://local?path=C%3A%2FMusic%2Fsong.mp3') === 'C:/Music/song.mp3',
      'Estrazione query param ?path= valida'
    );
    assert(
      extractTargetPathFromUrl('media://local?path=') === null,
      'Query param ?path= vuoto produce null (HTTP 400)'
    );
    assert(
      extractTargetPathFromUrl('media://local') === null,
      'URL senza parametro path produce null (HTTP 400)'
    );
    assert(
      extractTargetPathFromUrl('media://local?path=relative%2Fsong.mp3') === null,
      'Percorso relativo in ?path= produce null (HTTP 400)'
    );

    // --------------------------------------------------------------------------
    // 5. authorizeMediaPath FAIL-CLOSED e controlli sicurezza
    // --------------------------------------------------------------------------
    console.log('\n[TEST 5] authorizeMediaPath - Fail-Closed, UNC, Prefissi e Permessi:');
    const allowedRoots = new Set<string>([canonicalAuthDir]);
    const emptyRoots = new Set<string>();

    // RADICI VUOTE: FAIL-CLOSED (HTTP 403)
    const failClosedRes = await authorizeMediaPath(validSongPath, emptyRoots);
    assert(
      !failClosedRes.authorized && failClosedRes.status === 403,
      'FAIL-CLOSED: con radici autorizzate vuote, qualsiasi richiesta riceve HTTP 403'
    );

    // File valido in radice autorizzata: 200
    const okRes = await authorizeMediaPath(validSongPath, allowedRoots);
    assert(okRes.authorized && okRes.status === 200 && okRes.realPath === validSongPath, 'File audio valido autorizzato con HTTP 200');

    // .wma rifiutato con 403
    const wmaRes = await authorizeMediaPath(wmaSongPath, allowedRoots);
    assert(!wmaRes.authorized && wmaRes.status === 403, '.wma rifiutato con HTTP 403 (formato non supportato/escluso)');

    // Immagine passata come media audio rifiutata con 403
    const imgAsAudioRes = await authorizeMediaPath(imageInAuthDir, allowedRoots);
    assert(!imgAsAudioRes.authorized && imgAsAudioRes.status === 403, 'Immagine .jpg richiesta come audio rifiutata con HTTP 403');

    // File di testo o .exe rifiutati con 403
    const txtRes = await authorizeMediaPath(textFilePath, allowedRoots);
    assert(!txtRes.authorized && txtRes.status === 403, 'File .txt rifiutato con HTTP 403');
    const exeRes = await authorizeMediaPath(invalidExtSongPath, allowedRoots);
    assert(!exeRes.authorized && exeRes.status === 403, 'File .exe rifiutato con HTTP 403');

    // File fuori da radice autorizzata: 403
    const outsideRes = await authorizeMediaPath(outsideSongPath, allowedRoots);
    assert(!outsideRes.authorized && outsideRes.status === 403, 'File fuori dalla radice autorizzata rifiutato con HTTP 403');

    // Percorso vuoto o nullo o relativo: 400
    const emptyPathRes = await authorizeMediaPath('', allowedRoots);
    assert(!emptyPathRes.authorized && emptyPathRes.status === 400, 'Percorso vuoto rifiutato con HTTP 400');
    const nullPathRes = await authorizeMediaPath(null, allowedRoots);
    assert(!nullPathRes.authorized && nullPathRes.status === 400, 'Percorso null rifiutato con HTTP 400');
    const relPathRes = await authorizeMediaPath('relative/song.mp3', allowedRoots);
    assert(!relPathRes.authorized && relPathRes.status === 400, 'Percorso relativo rifiutato con HTTP 400');

    // Percorsi di rete UNC: 403
    const uncRes1 = await authorizeMediaPath('\\\\server\\share\\audio.mp3', allowedRoots);
    assert(!uncRes1.authorized && uncRes1.status === 403, 'Percorso UNC standard (\\\\server\\share) bloccato con HTTP 403');
    const uncRes2 = await authorizeMediaPath('//server/share/audio.mp3', allowedRoots);
    assert(!uncRes2.authorized && uncRes2.status === 403, 'Percorso UNC con slash (//server/share) bloccato con HTTP 403');
    const uncRes3 = await authorizeMediaPath('\\\\?\\UNC\\server\\share\\audio.mp3', allowedRoots);
    assert(!uncRes3.authorized && uncRes3.status === 403, 'Prefisso \\\\?\\UNC\\ bloccato con HTTP 403');

    // Gestione prefisso Windows locale valido \\?\C:\...
    const dosDevicePrefixPath = '\\\\?\\' + validSongPath;
    const dosDeviceRes = await authorizeMediaPath(dosDevicePrefixPath, allowedRoots);
    assert(
      dosDeviceRes.authorized && dosDeviceRes.status === 200,
      'Prefisso locale Windows valido (\\\\?\\C:\\...) autorizzato con HTTP 200'
    );

    // File inesistente: 404
    const notFoundRes = await authorizeMediaPath(path.join(canonicalAuthDir, 'non_existent.mp3'), allowedRoots);
    assert(!notFoundRes.authorized && notFoundRes.status === 404, 'File inesistente produce HTTP 404');

    // --------------------------------------------------------------------------
    // 6. authorizeCoverPath & Confinamento Reale Copertine
    // --------------------------------------------------------------------------
    console.log('\n[TEST 6] authorizeCoverPath - Validazione Estensioni e Confinamento:');
    // Copertina valida in cache
    const coverOk = await authorizeCoverPath('cover_art.jpg', canonicalCoversDir);
    assert(coverOk.authorized && coverOk.status === 200, 'Copertina valida in cache autorizzata con HTTP 200');

    // File audio in cartella cache rifiutato come copertina (separazione estensioni)
    const coverAudioRes = await authorizeCoverPath('fake_cover.mp3', canonicalCoversDir);
    assert(!coverAudioRes.authorized && coverAudioRes.status === 403, 'File audio (.mp3) richiesto come copertina rifiutato con HTTP 403');

    // Copertina HTML o script rifiutata
    const coverEvilRes = await authorizeCoverPath('evil.html', canonicalCoversDir);
    assert(!coverEvilRes.authorized && coverEvilRes.status === 403, 'File non immagine (.html) rifiutato con HTTP 403');

    // Symlink / Junction verso l'esterno
    if (symlinkCreated) {
      const symlinkRes = await authorizeCoverPath(symlinkCoverName, canonicalCoversDir);
      assert(
        !symlinkRes.authorized && symlinkRes.status === 403,
        'Symlink/Junction verso l esterno della cartella copertine rilevato via realpath e bloccato con HTTP 403'
      );
    } else {
      console.log('  [SKIP] Test symlink reale non supportato dall ambiente senza privilegi admin.');
    }

    console.log('\n══════════════════════════════════════════════════════════════════');
    console.log(`   RISULTATO TEST: ${passed} PASS, ${failed} FAIL`);
    console.log('══════════════════════════════════════════════════════════════════\n');

    if (failed > 0) {
      process.exit(1);
    }
  } finally {
    await fs.promises.rm(testTempDir, { recursive: true, force: true });
  }
}

runPasso3Tests().catch((err) => {
  console.error('Fatal error nei test Passo 3:', err);
  process.exit(1);
});
