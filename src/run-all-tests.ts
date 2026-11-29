import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';

export function discoverTestFiles(dir: string): string[] {
  const results: string[] = [];

  function walk(currentDir: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && (/^test-.*\.ts$/.test(entry.name) || /\.test\.ts$/.test(entry.name))) {
        results.push(fullPath);
      }
    }
  }

  walk(dir);
  return results.sort();
}

export function runAllTests(customDir?: string): void {
  const projectRoot = path.resolve(__dirname, '..');
  const srcDir = customDir ? path.resolve(customDir) : path.join(projectRoot, 'src');
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');

  const testFiles = discoverTestFiles(srcDir);
  console.log(`\n==================================================================`);
  console.log(`  ESECUZIONE SUITE COMPLETA DI TEST (${testFiles.length} file)`);
  console.log(`==================================================================\n`);

  let passed = 0;
  const failedFiles: string[] = [];

  for (const testFile of testFiles) {
    const relName = path.relative(projectRoot, testFile);
    console.log(`▶ Esecuzione: ${relName}`);
    const res = spawnSync(process.execPath, [tsxCli, testFile], {
      cwd: projectRoot,
      stdio: 'inherit',
    });

    if (res.status === 0) {
      passed++;
      console.log(`✔ PASS: ${relName}\n`);
    } else {
      failedFiles.push(relName);
      console.error(`✖ FAIL: ${relName} (exit code: ${res.status})\n`);
    }
  }

  console.log(`==================================================================`);
  console.log(`  RIEPILOGO SUITE: ${passed}/${testFiles.length} superati`);
  console.log(`==================================================================`);

  if (failedFiles.length > 0) {
    console.error(`✖ Suite fallita sui seguenti test: ${failedFiles.join(', ')}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runAllTests(process.argv[2]);
}
