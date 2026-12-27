import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {inspectClassFiles, runCommand, runtimeSnapshot, validateToolchains} from './run_java_compatibility.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const runner = path.join(root, 'build/release-cli/console/runner.js');
const fixture = path.join(root, 'classes/modern_fixture/ProcessLifecycle.java');
const record = path.join(root, 'build/java-process-lifecycle-results.json');
const main = 'classes.modern_test.ProcessLifecycle';
const management = 'classes.modern_test.ThreadManagement';
const managementFixture = path.join(root, 'classes/modern_fixture/ThreadManagement.java');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const releases = [21, 25];
const ledger = {schemaVersion:1, officialGate:false, broaderClaims:false, status:'started',
  fixtureSha256:sha(fs.readFileSync(fixture)), managementSha256:sha(fs.readFileSync(managementFixture)),
  runtime:runtimeSnapshot(root, runner),
  compilations:[], executions:[]};
const save = () => fs.writeFileSync(record, JSON.stringify(ledger, null, 2) + '\n');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-process-'));
const child = path.join(scratch, 'echo');
const missing = path.join(scratch, 'absent');
const timeoutMs = 60000;
const expected = {
  threads:'THREADS|live=2|daemon=1|peak=retained|total=retained|reset=live|virtual=excluded\n',
  metadata:'METADATA|current=true|uptime=true|loaded=true\n',
  child:'CHILD|argv=3|pipes=3|exit=7|cancel=2|reaped=true\n',
  browser:'LAUNCH|browser\n', denied:'LAUNCH|denied\n', missing:'LAUNCH|missing\n'
};

// Private, non-interpreting peer. An executable grant includes all its arguments.
// Never grant a shell, interpreter or guest-controlled executable to untrusted code.
const peer = `#!/usr/bin/python3 -I
import os, sys
if "DOPPIO_TRUSTED_PROCESS" in os.environ or "F3_PARENT_ONLY" in os.environ:
    sys.exit(99)
data = sys.stdin.buffer.read()
sys.stdout.buffer.write(("|".join(sys.argv[1:]) + "|").encode() + data)
sys.stderr.buffer.write(b"stderr")
sys.exit(7)
`;

function check(result, stdout) {
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.equal(result.exitCode, 0);
  assert.equal(result.error, null);
  assert.equal(result.signal, null);
  assert.equal(result.timedOut, false);
  assert.equal(result.outputLimitExceeded, false);
  assert.deepEqual(result.browserErrors ?? [], []);
  assert.equal(result.stdout, stdout);
  assert.equal(result.stderr, '');
}

let browser;
try {
  save();
  assert.equal(process.platform, 'linux');
  fs.accessSync('/usr/bin/python3', fs.constants.X_OK);
  fs.writeFileSync(child, peer, {mode:0o700, flag:'wx'});
  ledger.peerSha256 = sha(peer);
  const lock = fs.readFileSync(path.join(root, 'ci/java_compatibility_toolchains.lock.json'));
  const marker = JSON.parse(fs.readFileSync(path.join(root, 'build/java-compatibility-toolchains/toolchains.json')));
  validateToolchains(marker, JSON.parse(lock), sha(lock), releases);
  browser = await createBrowserSession({repoRoot:root});
  ledger.browser = browser.provenance;

  for (const release of releases) {
    const home = marker.toolchains.find(t => t.feature === release).home;
    const classes = path.join(scratch, String(release));
    fs.mkdirSync(classes);
    const result = await runCommand(path.join(home, 'bin/javac'),
      ['--release', String(release), '-g', '-d', classes, fixture, managementFixture], {cwd:scratch, timeoutMs});
    const compilation = {release, result};
    ledger.compilations.push(compilation);
    save();
    check(result, '');
    compilation.files = inspectClassFiles(classes, release, main);

    assert.deepEqual(inspectClassFiles(classes, release, management), compilation.files);
    const run = async (host, group, requested, approved) => {
      const mainClass = group === 'threads' ? management : main;
      const args = requested ? [group, requested] : [group];
      const entry = {release, host, group, approved:approved ?? null};
      ledger.executions.push(entry);
      assert.equal(sha(fs.readFileSync(child)), ledger.peerSha256);
      assert.deepEqual(inspectClassFiles(classes, release, main), compilation.files);
      const environment = {LANG:'C.UTF-8', TZ:'UTC', F3_PARENT_ONLY:'1'};
      if (approved) environment.DOPPIO_TRUSTED_PROCESS = approved;
      entry.result = host === 'chromium' ? await browser.execute({classesPath:classes, mainClass,
        arguments:args, standardInput:'', timeoutMs}) :
        await runCommand(host === 'node' ? process.execPath : path.join(home, 'bin/java'),
          [...(host === 'node' ? ['--no-deprecation',runner] : ['-XX:-UsePerfData','-Xverify:all']),
            '-cp',classes,mainClass,...args], {cwd:scratch, environment, timeoutMs});
      save();
      check(entry.result, expected[group]);
    };
    for (const host of ['native','node','chromium']) {
      await run(host, 'threads');
      await run(host, 'metadata');
    }
    await run('native', 'child', child);
    await run('node', 'child', child, child);
    await run('node', 'denied', child);
    await run('node', 'denied', child, missing);
    await run('node', 'missing', missing, missing);
    await run('chromium', 'browser', child);
  }
  assert.equal(ledger.executions.length, 24);
  assert.equal(sha(fs.readFileSync(managementFixture)), ledger.managementSha256);
  assert.equal(sha(fs.readFileSync(fixture)), ledger.fixtureSha256);
  assert.deepEqual(runtimeSnapshot(root, runner), ledger.runtime);
  await browser.verifyIntegrity();
  ledger.status = 'passed';
  console.log('Process lifecycle diagnostics passed (24 executions)');
} catch (error) {
  ledger.status = 'failed';
  ledger.failure = String(error);
  throw error;
} finally {
  save();
  if (browser) await browser.close();
  fs.rmSync(scratch, {recursive:true, force:true});
}
