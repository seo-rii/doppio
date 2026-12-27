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
const fixture = path.join(root, 'classes/modern_fixture/SoftReferenceLifecycle.java');
const filename = path.join(root, 'build/java-soft-reference-results.json');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const mainClass = 'classes.modern_test.SoftReferenceLifecycle';
const controls = {
  explicit:'EXPLICIT|clear=detached|enqueue=once|unregistered=cleared|null=queued\n',
  race:'RACE|platform=3|virtual=3|insertions=1|cleared=true\n'
};
const observations = {
  abandoned:'ABANDONED|cycle=collected|weak=2|resurrected=0\n',
  pressure:'PRESSURE|liveMiB=32|soft=2|naked=cleared|weak=1|phantom=1|detached=0|strong=preserved\n'
};
const groups = {...controls, ...observations};
const ledger = {schemaVersion:1, officialGate:false, fullReachabilitySemantics:false, guaranteedPreOomClearing:false,
  status:'started', sourceSha256:sha(fs.readFileSync(fixture)), runtime:runtimeSnapshot(root,runner),
  compilations:[], controls:[], observations:[]};
const save = () => fs.writeFileSync(filename, JSON.stringify(ledger,null,2) + '\n');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-soft-'));
const timeoutMs = 90000;
const preload = path.join(scratch, 'collection.cjs');

function check(result) {
  assert.equal(result.status,'passed', JSON.stringify(result));
  assert.equal(result.exitCode,0);
  assert.equal(result.timeoutMs,timeoutMs);
  assert.equal(result.error,null);
  assert.equal(result.signal,null);
  assert.equal(result.timedOut,false);
  assert.equal(result.outputLimitExceeded,false);
  assert.deepEqual(result.browserErrors ?? [],[]);
  assert.equal(result.stderr,'');
}

// Absence of notification in this finite observation window is inconclusive.
// Any wrong identity, premature delivery, duplicate or guest error still fails.
let browser;
try {
  save();
  const lock = fs.readFileSync(path.join(root,'ci/java_compatibility_toolchains.lock.json'));
  const marker = JSON.parse(fs.readFileSync(path.join(root,'build/java-compatibility-toolchains/toolchains.json')));
  validateToolchains(marker, JSON.parse(lock), sha(lock), [21,25]);
  ledger.preload = 'setInterval(() => globalThis.gc(), 250).unref();\n';
  fs.writeFileSync(preload, ledger.preload, {flag:'wx'});
  browser = await createBrowserSession({repoRoot:root});
  ledger.browser = browser.provenance;
  ledger.toolchainLockSha256 = sha(lock);
  for (const release of [21,25]) {
    const home = marker.toolchains.find(tool => tool.feature === release).home;
    const classesPath = path.join(scratch, String(release));
    fs.mkdirSync(classesPath);
    const result = await runCommand(path.join(home,'bin/javac'),
      ['--release',String(release),'-proc:none','-g','-d',classesPath,fixture], {cwd:scratch,timeoutMs});
    const compiled = {release,result};
    ledger.compilations.push(compiled);
    save();
    check(result);
    assert.equal(result.stdout,'');
    compiled.files = inspectClassFiles(classesPath,release,mainClass);
    for (const [group, output] of Object.entries(groups)) {
      const collect = Object.hasOwn(observations, group);
      const native = ['-XX:-UsePerfData', '-Xverify:all'];
      // Fit the 32 MiB live set alone, but not that set plus its 12 MiB soft owner.
      if (group === 'pressure') native.push('-Xms44m','-Xmx44m','-XX:+UseSerialGC','-XX:NewRatio=5');
      const node = ['--no-deprecation'];
      if (collect) node.push('--expose-gc','--require',preload);
      node.push(runner);
      for (const host of ['native','node','chromium']) {
        assert.deepEqual(inspectClassFiles(classesPath,release,mainClass),compiled.files);
        const row = {release,host,group};
        (collect ? ledger.observations : ledger.controls).push(row);
        row.result = host === 'chromium' ?
          await browser.execute({classesPath,mainClass,arguments:[group],timeoutMs,requestHostCollection:collect}) :
          await runCommand(host === 'node' ? process.execPath : path.join(home,'bin/java'),
            [...(host === 'node' ? node : native),'-cp',classesPath,mainClass,group], {cwd:scratch,timeoutMs});
        save();
        check(row.result);
        const prefix = host === 'chromium' ? ['chromium','Doppio.VM.CLI'] :
          host === 'node' ? [process.execPath,...node] : [path.join(home,'bin/java'),...native];
        assert.deepEqual(row.result.command,[...prefix,'-cp',host === 'chromium' ? '/classes' : classesPath,mainClass,group]);
        if (host === 'chromium' && collect) assert.ok(row.result.hostCollections > 0);
        if (collect) {
          row.observed = row.result.stdout === output;
          if (!row.observed) assert.match(row.result.stdout,group === 'pressure' ?
            /^UNOBSERVED\|mask=(?:[0-9]|1[0-4])\n$/ : /^UNOBSERVED\|mask=[0-2]\n$/);
        } else {
          assert.equal(row.result.stdout, output);
        }
        console.log(release, host, group, row.result.stdout.trim());
      }
    }
    assert.deepEqual(inspectClassFiles(classesPath,release,mainClass),compiled.files);
  }
  assert.equal(ledger.controls.length,12);
  assert.equal(ledger.observations.length,12);
  assert.equal(sha(fs.readFileSync(fixture)),ledger.sourceSha256);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  await browser.verifyIntegrity();
  ledger.status = ledger.observations.every(r => r.observed) ? 'observed' : 'inconclusive';
} catch (error) {
  ledger.status = 'failed';
  ledger.failure = String(error);
  throw error;
} finally {
  save();
  if (browser) await browser.close();
  fs.rmSync(scratch,{recursive:true,force:true});
}
