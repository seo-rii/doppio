import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {runCommand, runtimeSnapshot, validateToolchains} from './run_java_compatibility.mjs';

const root = process.cwd(), runner = path.resolve('build/release-cli/console/runner.js');
const source = path.resolve('ci/library_probes/ForeignProbe.java');
const expected = 'memory: layouts scalars endian slice overlap utf8 bounds alignment readonly owner shared expired\n' +
  'linker: int(int) downcall upcall absent\n' +
  'scalar calls: i32 i64 f32 f64 signed-zero mixed narrow void unbound closed\n' +
  'arrays: live heap alignment overlap equality mismatch streams endian copies\n' +
  'paths: reshape scale offset reverse slice bounds allocators\n' +
  'addresses: opaque typed target null heap-denial copy utf8 utf16 utf32\n';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker, JSON.parse(lock), hash(lock), [21, 25]);
const home = marker.toolchains.find(t => t.feature === 25).home;
const revision = () => execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
const ledger = {commit:revision(), runtime:runtimeSnapshot(root, runner), source:hash(fs.readFileSync(source)), rows:[]};
const save = () => fs.writeFileSync('build/foreign-memory-results.json', JSON.stringify(ledger, null, 2) + '\n');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-foreign-'));
let browser;
try {
  const mainClass = 'classes.modern_test.ForeignProbe';
  execFileSync(path.join(home, 'bin/javac'), ['--release', '25', '-proc:none', '-g', '-d', out, source], {cwd:out});
  const driver = () => fs.readFileSync(path.join(out, 'classes/modern_test/ForeignProbe.class'));
  ledger.driver = hash(driver());
  assert.equal(driver().readUInt16BE(6), 69);
  browser = await createBrowserSession({repoRoot:root});
  for (const host of ['native', 'node', 'chromium']) {
    const result = host === 'chromium' ? await browser.execute({classesPath:out, mainClass, timeoutMs:60000}) :
      await runCommand(host === 'native' ? path.join(home, 'bin/java') : process.execPath, [
        ...(host === 'native' ? ['-Xverify:all', '-XX:-UsePerfData', '--enable-native-access=ALL-UNNAMED'] :
          ['--no-deprecation', runner]), '-cp', out, mainClass], {cwd:out, timeoutMs:60000});
    ledger.rows.push({host, result});
    save();
    console.log(host, result.exitCode, result.stdout.trim(), result.stderr.slice(0, 490));
    assert.equal(hash(driver()), ledger.driver);
  }
  ledger.browserIntegrity = browser.verifyIntegrity();
  assert.equal(revision(), ledger.commit);
  assert.equal(hash(fs.readFileSync(source)), ledger.source);
  assert.deepEqual(runtimeSnapshot(root, runner), ledger.runtime);
  save();
  for (const {result} of ledger.rows) {
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, expected);
    assert.equal(result.stderr, '');
    assert.ok(!result.error && !result.timedOut && !result.outputLimitExceeded);
    assert.deepEqual(result.browserErrors || [], []);
  }
} finally {
  if (browser) await browser.close();
  fs.rmSync(out, {recursive:true, force:true});
}
