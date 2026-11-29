import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFileSync, spawnSync } from 'child_process';
import { discoverTestFiles } from './run-all-tests.js';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function createTinyWav(): Buffer {
  const buf = Buffer.alloc(48);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(40, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(4, 40);
  return buf;
}

async function runStep1Test(): Promise<void> {
  console.log('=== TEST PASSO 1: Isolamento os.tmpdir() e Suite Unificata npm test ===');

  const projectRoot = path.resolve(__dirname, '..');
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const runnerScript = path.join(projectRoot, 'src', 'test-runner.ts');
  const scannerScript = path.join(projectRoot, 'src', 'test-scanner.ts');
  const runAllScript = path.join(projectRoot, 'src', 'run-all-tests.ts');

  const tempCwd = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aura-step1-cwd-'));
  const tempMusicDir = path.join(tempCwd, 'music');
  await fs.promises.mkdir(tempMusicDir, { recursive: true });
  await fs.promises.writeFile(path.join(tempMusicDir, 'Artist - TestTrack.wav'), createTinyWav());

  const sentinelFile = path.join(tempCwd, 'library_data.json');
  const sentinelContent = '{"sentinel":true}';
  await fs.promises.writeFile(sentinelFile, sentinelContent, 'utf-8');

  try {
    // 1. Esegui test-runner.ts con cwd = tempCwd: non deve toccare tempCwd/library_data.json
    execFileSync(process.execPath, [tsxCli, runnerScript], {
      cwd: tempCwd,
      stdio: 'pipe',
    });

    const afterRunner = await fs.promises.readFile(sentinelFile, 'utf-8');
    assert(
      afterRunner === sentinelContent && !fs.existsSync(`${sentinelFile}.bak`),
      `test-runner.ts ha scritto in process.cwd()/library_data.json invece che in os.tmpdir()!`
    );
    console.log('✔ 1. test-runner.ts scrive solo in os.tmpdir() e mai in process.cwd()');

    // 2. Esegui test-scanner.ts con cwd = tempCwd: non deve toccare tempCwd/library_data.json
    execFileSync(process.execPath, [tsxCli, scannerScript, tempMusicDir], {
      cwd: tempCwd,
      stdio: 'pipe',
    });

    const afterScanner = await fs.promises.readFile(sentinelFile, 'utf-8');
    assert(
      afterScanner === sentinelContent && !fs.existsSync(`${sentinelFile}.bak`),
      `test-scanner.ts ha scritto in process.cwd()/library_data.json invece che in os.tmpdir()!`
    );
    console.log('✔ 2. test-scanner.ts scrive solo in os.tmpdir() e mai in process.cwd()');

    // 3. Verifica che package.json "test" esegua run-all-tests.ts e che tutti i file di test siano inclusi
    const pkgJson = JSON.parse(await fs.promises.readFile(path.join(projectRoot, 'package.json'), 'utf-8'));
    const testCmd: string = pkgJson.scripts?.test || '';
    assert(
      testCmd.includes('run-all-tests'),
      `package.json scripts.test esegue solo '${testCmd}' invece dell'intera suite di test!`
    );

    const discovered = discoverTestFiles(path.join(projectRoot, 'src')).map((f) => path.basename(f));
    assert(discovered.includes('test-runner.ts'), 'Manca test-runner.ts nella suite');
    assert(discovered.includes('test-scanner.ts'), 'Manca test-scanner.ts nella suite');
    assert(discovered.includes('waveform-and-security.test.ts'), 'Manca waveform-and-security.test.ts nella suite');
    console.log(`✔ 3. Suite unificata rileva tutti i ${discovered.length} file di test`);

    // 4. Verifica che run-all-tests.ts fallisca (exit code != 0) se almeno un test fallisce
    const tempFailSuite = path.join(tempCwd, 'fail-suite');
    await fs.promises.mkdir(tempFailSuite, { recursive: true });
    await fs.promises.writeFile(path.join(tempFailSuite, 'test-ok.ts'), 'process.exit(0);', 'utf-8');
    await fs.promises.writeFile(path.join(tempFailSuite, 'test-fail.ts'), 'process.exit(1);', 'utf-8');

    const failRun = spawnSync(process.execPath, [tsxCli, runAllScript, tempFailSuite], {
      cwd: tempCwd,
      stdio: 'pipe',
    });
    assert(failRun.status !== 0, 'run-all-tests.ts deve fallire con exit code != 0 se un test fallisce!');
    console.log('✔ 4. run-all-tests.ts restituisce exit code != 0 se un singolo test fallisce');

    console.log('=== TEST PASSO 1 SUPERATO ===');
  } finally {
    await fs.promises.rm(tempCwd, { recursive: true, force: true });
  }
}

runStep1Test().catch((err) => {
  console.error('✖ TEST PASSO 1 FALLITO:', err.message);
  process.exit(1);
});
