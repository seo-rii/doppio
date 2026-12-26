import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(here));
const main = 'classes.modern_test.ReferenceLifecycle';
const source = path.join(root, 'classes/modern_fixture/ReferenceLifecycle.java');
const runner = path.join(root, 'build/release-cli/console/runner.js');
const filename = path.join(root, 'build/java-reference-lifecycle-results.json');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fileHash = file => sha(fs.readFileSync(file));
const sourceHash = '0fc8a4e268da0f238bd8e7c3c12170288c381904bd50fbe80794929bc08c7991';
// Original locked javac --release 21/25 -g bytecode. Neither driver receives transformed inputs.
const driverTrees = {
  21: {
    treeSha256:'f899b0856a7074b50138b2f45df19c34917f66749d03b3e2d21983f2117e40b3',
    files:[{path:'classes/modern_test/ReferenceLifecycle.class',size:10702,major:65,minor:0,
      sha256:'490ad4fc0e0ef8899ce1b9df560caf493f19828683f86d2891d97eef8f413b21'}]
  },
  25: {
    treeSha256:'12700d41115a062e45880c0f925ebf167ba0284db02658942eb9dfd00eca0c54',
    files:[{path:'classes/modern_test/ReferenceLifecycle.class',size:10702,major:69,minor:0,
      sha256:'11949af37e6263a3dd10e6e865356793506268bde3878670e5fdf56442dec3ba'}]
  }
};
const releases = [21, 25];
const hosts = ['native', 'node', 'chromium'];
const expected = {
  explicit:'CLEANER|explicit|recursive=once|failure=identical|retries=0',
  concurrent:'CLEANER|concurrent|callers=4|actions=1|owner=caller',
  queue:'REFERENCE|queue|clear=detached|weak=once|phantom=once',
  enqueue:'REFERENCE|enqueue|identity=true|weak=cleared|phantom=cleared|unregistered=cleared',
  cancellation:'REFERENCE|cancellation|interrupted=true|flag=cleared|queue=reused',
  factory:'CLEANER|factory|created=1|daemon=true|started=true'
};
const groups = Object.keys(expected);
const inventory = releases.flatMap(release => groups.flatMap(group =>
  hosts.map(host => ({release, group, host}))));
const limits = {native: 30000, node: 60000, chromium: 60000, javac: 60000};
const flags = {
  automaticGC:false, automaticReferenceProcessing:false, automaticCleanerExecution:false,
  fullReachabilitySemantics:false, ioResourceLifetime:false, completeJavaSe:false
};

export function validateMode(args) {
  assert.deepEqual(args, ['--browser'], 'D4 requires the complete native, Node and Chromium inventory');
}

export function createLedger() {
  return {schemaVersion: 1, phaseId: 'D4', packageId:'LIB-004', officialGate: true, status: 'running',
    scope: 'Explicit reference queue, interrupted removal and cleaner ownership controls only',
    broaderClaims: {...flags}, fixtureSha256: sourceHash, compilations: [],
    executions: inventory.map(cell => ({...cell, status: 'not-run'}))};
}

function assertSuccess(result, timeoutMs) {
  assert.equal(result.status, 'passed');
  assert.equal(result.exitCode, 0);
  assert.equal(result.error, null);
  assert.equal(result.signal, null);
  assert.equal(result.timedOut, false);
  assert.equal(result.outputLimitExceeded, false);
  assert.equal(result.timeoutMs, timeoutMs);
  assert.equal(result.stderr, '');
  assert.equal(typeof result.stdout, 'string');
}

export function parseOutcomes(group, output) {
  assert.ok(groups.includes(group));
  const lines = output.replaceAll('\r\n', '\n').split('\n');
  assert.deepEqual(lines,[expected[group],'']);
  return [{id:group, observed:lines[0]}];
}

export function checkExecution(cell, compilation) {
  const {host, group, release, result} = cell;
  assert.ok(hosts.includes(host) && releases.includes(release) && groups.includes(group));
  assert.equal(compilation.release, release);
  assertSuccess(result, limits[host]);
  const prefix = host === 'native' ? [path.join(compilation.home, 'bin/java'), '-XX:-UsePerfData', '-Xverify:all'] :
    host === 'chromium' ? ['chromium', 'Doppio.VM.CLI'] :
    [process.execPath, '--no-deprecation', runner];
  assert.deepEqual(result.command, [...prefix, '-cp', host === 'chromium' ? '/classes' : compilation.output, main, group]);
  assert.equal(result.cwd, host === 'chromium' ? '/work' : path.dirname(compilation.output));
  if (host === 'chromium') assert.deepEqual(result.browserErrors, []);
  return parseOutcomes(group, result.stdout);
}

function compilerArgs(record) {
  return ['--release', String(record.release), '-encoding', 'UTF-8', '-proc:none', '-g',
    '-sourcepath', record.empty, '-classpath', record.empty, '-d', record.output, source];
}

export function driverInventory(release) {
  assert.ok(releases.includes(release));
  return structuredClone(driverTrees[release]);
}

export function checkCompilation(record) {
  const {files,treeSha256} = driverInventory(record.release);
  assertSuccess(record.result,limits.javac);
  assert.equal(record.result.stdout,'');
  assert.deepEqual(record.result.command,[path.join(record.home,'bin/javac'),...compilerArgs(record)]);
  assert.equal(record.result.cwd,path.dirname(record.output));
  assert.deepEqual(record.files,files,'Original compiler output, SHA-256 and header');
  assert.equal(record.treeSha256,treeSha256);
}

export function checkLedger(ledger, initial = false) {
  const contract = createLedger();
  for (const key of ['schemaVersion','phaseId','packageId','officialGate','broaderClaims','scope','fixtureSha256']) {
    assert.deepEqual(ledger[key], contract[key]);
  }
  assert.deepEqual(ledger.executions.map(({release, group, host}) => ({release, group, host})), inventory);
  if (initial) return assert.deepEqual(ledger, contract);
  assert.equal(ledger.status, 'passed');
  assert.deepEqual(ledger.compilations.map(r => r.release), releases);
  assert.deepEqual(ledger.gitStart, ledger.gitEnd);
  assert.match(ledger.gitStart, /^[a-f0-9]{40}$/);
  assert.deepEqual(ledger.inputDigests, inputDigests());
  assert.equal(ledger.integrityVerified, true);
  const lock = JSON.parse(fs.readFileSync(path.join(root,'ci/java_compatibility_toolchains.lock.json')));
  assert.deepEqual(ledger.toolchains.map(t => [t.id,t.feature,t.treeSha256]),
    lock.toolchains.map(t => [t.id,t.feature,t.treeSha256]));
  assert.equal(ledger.runtime.entrypoint, runner);
  assert.equal(ledger.runtime.snapshotSha256, sha(JSON.stringify(ledger.runtime.files)));
  assert.equal(ledger.browserIntegrity.status, 'verified');
  for (const key of ['adapter','runtime','bootstrap','browserfs','chromiumExecutable']) {
    assert.match(ledger.browserIntegrity[key + 'Sha256'], /^[0-9a-f]{64}$/);
    assert.equal(ledger.browserIntegrity[key + 'Sha256'], ledger.browser[key].sha256);
  }
  for (const record of ledger.compilations) {
    checkCompilation(record);
    assert.equal(record.home, ledger.toolchains.find(t => t.feature === record.release).home);
  }
  let outcomes = 0;
  for (const cell of ledger.executions) {
    assert.equal(cell.status, 'passed');
    assert.equal(cell.error, undefined);
    const compiled = ledger.compilations.find(c => c.release === cell.release);
    assert.deepEqual(cell.outcomes, checkExecution(cell, compiled));
    assert.equal(cell.treeSha256, compiled.treeSha256);
    outcomes += cell.outcomes.length;
  }
  assert.equal(outcomes, 36);
  assert.deepEqual(ledger.summary, {cells: 36, passed: 36, outcomes: 36});
}

function inputDigests() {
  assert.equal(fileHash(source), sourceHash, 'Unexpected reference lifecycle fixture source');
  const relative = ['classes/modern_fixture/ReferenceLifecycle.java', 'ci/java_reference_lifecycle_test.mjs',
    'ci/java_reference_lifecycle_contract_test.mjs', 'ci/java_compatibility_toolchains.lock.json',
    'ci/run_java_compatibility.mjs', 'ci/java_compatibility_browser.mjs', 'ci/prepare_java_compatibility_toolchains.mjs',
    'tasks/modern_java.ts', 'package.json', 'yarn.lock', '.github/workflows/modern-java.yml'];
  return Object.fromEntries(relative.map(f => [f,fileHash(path.join(root,f))]));
}

function writeLedger(ledger) {
  fs.mkdirSync(path.dirname(filename), {recursive:true});
  assert.ok(!fs.lstatSync(path.dirname(filename)).isSymbolicLink());
  if (fs.existsSync(filename)) {
    const stat = fs.lstatSync(filename);
    assert.ok(stat.isFile() && stat.nlink === 1);
    assert.equal(JSON.parse(fs.readFileSync(filename)).phaseId, 'D4');
  }
  const scratch = filename + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(scratch, JSON.stringify(ledger, null, 2) + '\n', {flag: 'wx', mode: 0o600});
    fs.renameSync(scratch, filename);
  } finally {
    if (fs.existsSync(scratch)) fs.unlinkSync(scratch);
  }
}

async function execute(ledger) {
  checkLedger(ledger, true);
  writeLedger(ledger);
  const {runCommand, runtimeSnapshot, inspectClassFiles, validateToolchains} = await import('./run_java_compatibility.mjs');
  const {treeDigest} = await import('./prepare_java_compatibility_toolchains.mjs');
  const {createBrowserSession} = await import('./java_compatibility_browser.mjs');
  const git = async args => {
    const r = await runCommand('git', args, {cwd:root, timeoutMs:10000});
    assertSuccess(r, 10000);
    return r.stdout.trim();
  };
  const head = async () => {
    assert.equal(await git(['status','--porcelain=v1','--untracked-files=no']), '', 'Tracked inputs changed');
    const files = Object.keys(ledger.inputDigests);
    await git(['ls-files','--error-unmatch','--',...files]);
    return git(['rev-parse','--verify','HEAD']);
  };
  ledger.inputDigests = inputDigests();
  ledger.gitStart = await head();
  ledger.node = {version:process.version, executable:process.execPath};
  const lockBytes = fs.readFileSync(path.join(root,'ci/java_compatibility_toolchains.lock.json'));
  const lock = JSON.parse(lockBytes);
  const marker = JSON.parse(fs.readFileSync(path.join(root,'build/java-compatibility-toolchains/toolchains.json')));
  validateToolchains(marker, lock, sha(lockBytes), releases);
  ledger.toolchains = marker.toolchains.map(t => ({...t,treeSha256:lock.toolchains.find(l=>l.id===t.id).treeSha256}));
  const verifyJdks = () => {
    for (const tool of ledger.toolchains) assert.equal(treeDigest(tool.home), tool.treeSha256);
  };
  verifyJdks();
  ledger.runtime = runtimeSnapshot(root, runner);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-reference-lifecycle-'));
  let session;
  try {
    const empty = path.join(scratch,'empty');
    fs.mkdirSync(empty);
    session = await createBrowserSession({repoRoot:root});
    ledger.browser = session.provenance;
    const integrity = () => {
      assert.deepEqual(inputDigests(), ledger.inputDigests);
      assert.deepEqual(runtimeSnapshot(root,runner), ledger.runtime);
      assert.deepEqual(fs.readdirSync(empty), []);
      for (const r of ledger.compilations) {
        assert.deepEqual(inspectClassFiles(r.output,r.release,main),r.files);
        assert.equal(treeDigest(r.output),r.treeSha256);
      }
      return session.verifyIntegrity();
    };
    for (const release of releases) {
      integrity();
      const home = ledger.toolchains.find(t => t.feature === release).home;
      const directory = path.join(scratch, String(release));
      const output = path.join(directory,'classes');
      fs.mkdirSync(output, {recursive:true});
      const compiled = {release, home, output, empty};
      ledger.compilations.push(compiled);
      writeLedger(ledger);
      compiled.result = await runCommand(path.join(home,'bin/javac'), compilerArgs(compiled),
        {cwd:directory,timeoutMs:limits.javac});
      writeLedger(ledger);
      assertSuccess(compiled.result,limits.javac);
      compiled.files = inspectClassFiles(output, release, main);
      compiled.treeSha256 = treeDigest(output);
      checkCompilation(compiled);
      for (const cell of ledger.executions.filter(c => c.release === release)) {
        integrity();
        const {host,group} = cell;
        cell.treeSha256 = compiled.treeSha256;
        cell.status = 'running';
        writeLedger(ledger);
        try {
          cell.result = host === 'chromium' ?
            await session.execute({classesPath:output,mainClass:main,arguments:[group],standardInput:'',timeoutMs:limits[host]}) :
            await runCommand(host === 'native' ? path.join(home,'bin/java') : process.execPath,
              [...(host === 'native' ? ['-XX:-UsePerfData','-Xverify:all'] : ['--no-deprecation',runner]),
                '-cp', output, main, group],
              {cwd:directory,timeoutMs:limits[host],standardInput:''});
          cell.outcomes = checkExecution(cell,compiled);
          cell.status = 'passed';
        } catch (error) {
          cell.status = 'failed';
          cell.error = error.stack;
          console.error(release,group,host,cell.error);
        }
        writeLedger(ledger);
        integrity();
      }
    }
    verifyJdks();
    ledger.browserIntegrity = integrity();
    ledger.gitEnd = await head();
    assert.equal(ledger.gitEnd, ledger.gitStart);
    ledger.integrityVerified = true;
  } finally {
    try { if (session) await session.close(); }
    finally { fs.rmSync(scratch,{recursive:true,force:true}); }
  }
  ledger.summary = {cells:ledger.executions.length,passed:ledger.executions.filter(c=>c.status==='passed').length,
    outcomes:ledger.executions.reduce((sum,c)=>sum+(c.outcomes?.length??0),0)};
  assert.equal(ledger.summary.passed, inventory.length);
  ledger.status = 'passed';
  checkLedger(ledger);
}

if (process.argv[1] && path.resolve(process.argv[1]) === here) {
  validateMode(process.argv.slice(2));
  const ledger = createLedger();
  try {
    await execute(ledger);
    console.log('PASS D4 explicit reference lifecycle, 36 cells and 36 outcomes');
  } catch (error) {
    ledger.status = 'failed';
    ledger.error = error.stack;
    process.exitCode = 1;
    console.error(ledger.error);
  } finally {
    writeLedger(ledger);
  }
}
