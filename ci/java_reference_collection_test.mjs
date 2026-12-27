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
const fixture = path.join(root, 'classes/modern_fixture/ReferenceCollection.java');
const filename = path.join(root, 'build/java-reference-collection-results.json');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const mainClass = 'classes.modern_test.ReferenceCollection';
const output = 'COLLECTED|weak=1|phantom=1|detached=0|naked=cleared|duplicate=0\n';
const ledger = {schemaVersion:1, officialGate:false, fullReachabilitySemantics:false,
  status:'started', sourceSha256:sha(fs.readFileSync(fixture)), runtime:runtimeSnapshot(root,runner),
  compilations:[], observations:[]};
const save = () => fs.writeFileSync(filename, JSON.stringify(ledger,null,2) + '\n');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-reference-'));
const timeoutMs = 90000;
const preload = path.join(scratch, 'collection.cjs');

function check(result) {
  assert.equal(result.status,'passed', JSON.stringify(result));
  assert.equal(result.exitCode,0);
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
  for (const release of [21,25]) {
    const home = marker.toolchains.find(tool => tool.feature === release).home;
    const classesPath = path.join(scratch, String(release));
    fs.mkdirSync(classesPath);
    const result = await runCommand(path.join(home,'bin/javac'),
      ['--release',String(release),'-g','-d',classesPath,fixture], {cwd:scratch,timeoutMs});
    const compiled = {release,result};
    ledger.compilations.push(compiled);
    save();
    check(result);
    assert.equal(result.stdout,'');
    compiled.files = inspectClassFiles(classesPath,release,mainClass);
    for (const host of ['native','node','chromium']) {
      assert.deepEqual(inspectClassFiles(classesPath,release,mainClass),compiled.files);
      const row = {release,host};
      ledger.observations.push(row);
      row.result = host === 'chromium' ?
        await browser.execute({classesPath,mainClass,timeoutMs,requestHostCollection:true}) :
        await runCommand(host === 'node' ? process.execPath : path.join(home,'bin/java'),
          [...(host === 'node' ? ['--no-deprecation','--expose-gc','--require',preload,runner] :
            ['-XX:-UsePerfData','-Xverify:all']),'-cp',classesPath,mainClass], {cwd:scratch,timeoutMs});
      save();
      check(row.result);
      if (host === 'chromium') assert.ok(row.result.hostCollections > 0);
      row.observed = row.result.stdout === output;
      if (!row.observed) assert.match(row.result.stdout,/^UNOBSERVED\|weak=(?:0\|phantom=[01]|1\|phantom=0)\n$/);
      console.log(release, host, row.result.stdout.trim());
    }
  }
  assert.equal(ledger.observations.length,6);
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
