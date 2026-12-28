import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compareLibrary} from './java_library_comparison.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';

await compareLibrary({
  name:'java-console',
  phase:'F1',
  inventory:{ConsoleContracts:3, ConsoleLocale:2},
  only25:['ConsoleLocale'],
  summary:{cells:9, outcomes:24}
});

const root = fileURLToPath(new URL('../', import.meta.url));
const runner = path.join(root, 'build/release-cli/console/runner.js');
const ledger = path.join(root, 'build/java-console-results.json');
const report = JSON.parse(fs.readFileSync(ledger, 'utf8'));
const save = () => fs.writeFileSync(ledger, JSON.stringify(report, null, 2) + '\n');
const marker = JSON.parse(fs.readFileSync(path.join(root, 'build/java-compatibility-toolchains/toolchains.json')));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-console-'));
report.status = 'running';
report.terminals = [];
save();
try {
  const empty = path.join(scratch, 'empty');
  fs.mkdirSync(empty);
  for (const {name, release, treeSha256} of report.compilations) {
    const home = marker.toolchains.find(tool => tool.feature === release).home;
    const classes = path.join(scratch, name + release);
    const source = path.join(root, 'classes/modern_fixture', name + '.java');
    fs.mkdirSync(classes);
    execFileSync(path.join(home, 'bin/javac'), ['--release', String(release), '-g', '-proc:none',
      '-encoding', 'UTF-8', '-sourcepath', empty, '-classpath', empty, '-d', classes, source],
      {cwd:scratch, timeout:120000});
    assert.equal(treeDigest(classes), treeSha256);
    const actual = JSON.parse(execFileSync('python3', [path.join(root, 'ci/java_console_pty.py'),
      path.join(home, 'bin/java'), process.execPath, runner, classes, name, String(release)],
      {cwd:scratch, encoding:'utf8', timeout:260000}));
    assert.equal(treeDigest(classes), treeSha256);
    assert.equal(actual.name, name);
    assert.equal(actual.release, release);
    assert.equal(actual.matches, true);
    report.terminals.push(actual);
    save();
    console.log(name, release, 'native and Node terminal output and echo matched');
  }
  assert.equal(report.terminals.length, 3);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = String(error);
  throw error;
} finally {
  save();
  fs.rmSync(scratch, {recursive:true, force:true});
}
