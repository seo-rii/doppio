import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {runCommand, validateToolchains} from './run_java_compatibility.mjs';

const mainClass = 'classes.modern_test.MappedResource';
const source = path.resolve('ci/library_probes/MappedResource.java');
const runtime = path.resolve('build/release-cli');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker, JSON.parse(lock), createHash('sha256').update(lock).digest('hex'), [21, 25]);

// Check the actual VM heap and descriptor table at guest shutdown. Merely
// invoking clean() twice would also pass if the unmapper never ran.
const inspect = `
  const assert = require('node:assert/strict');
  const [runtime, classes, main] = process.argv.slice(1);
  const launch = require(runtime + '/src/java_cli').default;
  const mappings = require(runtime + '/src/natives/java_nio').mappedByteBufferMappings;
  const {VM: {FDState}} = require(runtime + '/src/doppiojvm');
  let vm;
  launch(['-cp', classes, main], {
    doppioHomePath: runtime, nativeClasspath: [], launcherName: 'mapped-resource',
    intMode: false, dumpJITStats: false, tmpDir: classes
  }, code => {
    assert.equal(code, 0);
    assert.equal(mappings.has(vm.getHeap()), false);
    assert.deepEqual(Object.keys(FDState._retentions), []);
  }, instance => { vm = instance; });
`;

test('a registered channel closes independently of its mapped buffer', async t => {
  const browser = await createBrowserSession({repoRoot: process.cwd()});
  t.after(() => browser.close());
  for (const release of [21, 25]) {
    const home = marker.toolchains.find(item => item.feature === release).home;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-mapped-'));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    execFileSync(path.join(home, 'bin/javac'),
      ['--release', String(release), '-proc:none', '-g', '-d', dir, source], {cwd: dir, timeout: 60000});
    const driver = path.join(dir, 'classes/modern_test/MappedResource.class');
    const bytes = fs.readFileSync(driver);
    assert.equal(bytes.readUInt16BE(6), release + 44);
    for (const host of ['native', 'node', 'chromium']) {
      const options = {cwd: dir, timeoutMs: 60000};
      const result = host === 'chromium' ?
        await browser.execute({classesPath: dir, mainClass, timeoutMs: options.timeoutMs}) :
        host === 'node' ?
          await runCommand(process.execPath, ['--no-deprecation', '-e', inspect, runtime, dir, mainClass], options) :
          await runCommand(path.join(home, 'bin/java'), [
            '-XX:-UsePerfData', '-Xverify:all', '-Djava.io.tmpdir=' + dir,
            '--add-opens', 'java.base/java.nio=ALL-UNNAMED',
            '--add-opens', 'java.base/jdk.internal.ref=ALL-UNNAMED',
            '-cp', dir, mainClass], options);
      assert.equal(result.status, 'passed', JSON.stringify(result));
      assert.equal(result.exitCode, 0);
      assert.deepEqual(result.browserErrors ?? [], []);
      assert.equal(result.stderr, '');
      assert.equal(result.stdout, 'MAPPED|closed=true|forced=42|cleaned=twice\n');
      assert.deepEqual(fs.readFileSync(driver), bytes);
      t.diagnostic('JDK ' + release + ' ' + host + ' verified');
    }
  }
  assert.equal(browser.verifyIntegrity().status, 'verified');
});
