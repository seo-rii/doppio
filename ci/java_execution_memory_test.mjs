import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(here));
const main = 'classes.modern_test.JavaExecutionMemory';
const source = path.join(root, 'classes/modern_fixture/JavaExecutionMemory.java');
const runner = path.join(root, 'build/release-cli/console/runner.js');
const filename = path.join(root, 'build/java-execution-memory-results.json');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fileHash = file => sha(fs.readFileSync(file));
const sourceHash = '2576713a22c97cdedd8e2d97e613221bb9a8c81c444647dbdfbc14552835da12';
// Compiled with the locked javac versions below. Inspection of produce and consume
// found backward volatile polling branches and no invoke instructions in either loop.
const driverHashes = {
  21: {
    'JavaExecutionMemory.class':'0c46e3806dd28fe828e68d261aaded8f906e5c4463154a0816c4408901d17e15',
    'JavaExecutionMemory$Action.class':'990734b7d7f3b88d5cbb7695015a09c2c45a230de5fc1e2706d5d77069c8ec08',
    'JavaExecutionMemory$Worker.class':'9a861cc3c0c7acea6d283d0ed49b32389bb586a7793767e9b04f85eb5b10e176'
  },
  25: {
    'JavaExecutionMemory.class':'81fe296d674e6be7d7abbad887a1459edd990d92de14926a30986204457ffca3',
    'JavaExecutionMemory$Action.class':'3d971ca01ba677738f9d22fd1626c34dd22db5461a4beb569e09f321fa5d45c9',
    'JavaExecutionMemory$Worker.class':'7845877c8bd88ac2c33ad53a380491aa2588e7ece2c683f4878cedb4ff22fb9c'
  }
};
const releases = [21, 25];
const hosts = ['native', 'node', 'chromium'];
const expected = {
  memory: [
    'CASE|start-join|result=42',
    'CASE|volatile|rounds=16|sum=2312',
    'CASE|release-acquire|rounds=16|sum=2312',
    /^CASE\|atomic-tickets\|winner=([123])\|successes=1\|tickets=48$/,
    'CASE|mutual-exclusion|workers=7|updates=48',
    'CASE|long-cas|reject-high=true|reject-low=true|restored=123456789abcde1',
    'CASE|reference-cas|distinct=true|stale=rejected|null=restored'
  ],
  control: [
    'CASE|wait-notify|depth=2|result=42',
    'CASE|wait-interrupt|result=42|finally=1',
    'CASE|task-cancel|result=cancelled|finally=1',
    'CASE|task-completion|result=42|cause=identical',
    'CASE|pre-interrupted-sleep|cleared=true|finally=1'
  ],
  progress: [
    'CASE|call-free-progress|rounds=4|sum=30'
  ]
};
const groups = Object.keys(expected);
const profiles = group => group === 'progress' ? [...hosts, 'node-int'] : hosts;
const inventory = releases.flatMap(release => groups.flatMap(group =>
  profiles(group).map(host => ({release, group, host}))));
const limits = {native: 30000, node: 60000, 'node-int':60000, chromium: 60000, javac: 60000};
const flags = {
  fullMemoryModelConformance: false, allVarHandleModes: false, crossThreadBootstrapLinkage: false,
  virtualThreads: false, fullConcurrentLibrarySupport: false, hostParallelExecution: false
};

export function validateMode(args) {
  assert.deepEqual(args, ['--browser'], 'D1 requires the complete native, Node and Chromium inventory');
}

export function createLedger() {
  return {schemaVersion: 1, phaseId: 'D1', packageId: 'JVM-010', status: 'running',
    scope: 'Selected start, join, publication, monitor, atomic, interruption and FutureTask effects',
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
  const rules = expected[group];
  assert.deepEqual(lines.slice(rules.length), ['EXECUTION_MEMORY_OK|' + group + '|' + rules.length, '']);
  return rules.map((rule, index) => {
    const line = lines[index];
    if (typeof rule === 'string') assert.equal(line, rule);
    else assert.match(line, rule);
    return {id: line.split('|')[1], observed: line};
  });
}

// Winners are observed independently. There is no requirement that multiple VMs
// select the same thread or that every possible winner appear in a run.
export function checkExecution(cell, compilation) {
  const {host, group, release, result} = cell;
  assert.ok(profiles(group).includes(host) && releases.includes(release) && groups.includes(group));
  assert.equal(compilation.release, release);
  assertSuccess(result, limits[host]);
  const prefix = host === 'native' ? [path.join(compilation.home, 'bin/java'), '-XX:-UsePerfData', '-Xverify:all'] :
    host === 'chromium' ? ['chromium', 'Doppio.VM.CLI'] :
    [process.execPath, '--no-deprecation', runner, ...(host === 'node-int' ? ['-Xint'] : [])];
  assert.deepEqual(result.command, [...prefix, '-cp', host === 'chromium' ? '/classes' : compilation.output, main, group]);
  assert.equal(result.cwd, host === 'chromium' ? '/work' : path.dirname(compilation.output));
  if (host === 'chromium') assert.deepEqual(result.browserErrors, []);
  return parseOutcomes(group, result.stdout);
}

function compilerArgs(record) {
  return ['--release', String(record.release), '-encoding', 'UTF-8', '-proc:none', '-g',
    '-sourcepath', record.empty, '-classpath', record.empty, '-d', record.output, source];
}

function checkCompilation(record) {
  assertSuccess(record.result, limits.javac);
  assert.equal(record.result.stdout, '');
  assert.deepEqual(record.result.command, [path.join(record.home, 'bin/javac'), ...compilerArgs(record)]);
  assert.equal(record.result.cwd, path.dirname(record.output));
  assert.deepEqual(record.files.map(f => f.path).sort(), ['', '$Action', '$Worker'].map(suffix =>
    main.replaceAll('.', '/') + suffix + '.class').sort());
  for (const file of record.files) {
    assert.equal(file.major, record.release + 44);
    assert.equal(file.minor, 0);
    assert.ok(Number.isSafeInteger(file.size) && file.size > 8);
    assert.equal(file.sha256, driverHashes[record.release][path.basename(file.path)], 'Unmodified locked compiler output');
  }
  assert.match(record.treeSha256, /^[0-9a-f]{64}$/);
}

export function checkLedger(ledger, initial = false) {
  const contract = createLedger();
  for (const key of ['schemaVersion','phaseId','packageId','broaderClaims','scope','fixtureSha256']) {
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
    const compiled = ledger.compilations.find(c => c.release === cell.release);
    assert.deepEqual(cell.outcomes, checkExecution(cell, compiled));
    assert.equal(cell.treeSha256, compiled.treeSha256);
    outcomes += cell.outcomes.length;
  }
  assert.equal(outcomes, 80);
  assert.deepEqual(ledger.summary, {cells: 20, passed: 20, outcomes: 80});
}

function inputDigests() {
  assert.equal(fileHash(source), sourceHash, 'Unexpected Java execution probe source');
  const relative = ['classes/modern_fixture/JavaExecutionMemory.java', 'ci/java_execution_memory_test.mjs',
    'ci/java_execution_memory_contract_test.mjs', 'ci/java_compatibility_toolchains.lock.json',
    'ci/run_java_compatibility.mjs', 'ci/java_compatibility_browser.mjs', 'ci/prepare_java_compatibility_toolchains.mjs'];
  return Object.fromEntries(relative.map(f => [f, fileHash(path.join(root, f))]));
}

function writeLedger(ledger) {
  fs.mkdirSync(path.dirname(filename), {recursive:true});
  assert.ok(!fs.lstatSync(path.dirname(filename)).isSymbolicLink());
  if (fs.existsSync(filename)) {
    const stat = fs.lstatSync(filename);
    assert.ok(stat.isFile() && stat.nlink === 1);
    assert.equal(JSON.parse(fs.readFileSync(filename)).phaseId, 'D1');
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
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-memory-'));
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
                ...(host === 'node-int' ? ['-Xint'] : []), '-cp', output, main, group],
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
    console.log('PASS D1 execution and memory model, 20 cells and 80 outcomes');
  } catch (error) {
    ledger.status = 'failed';
    ledger.error = error.stack;
    process.exitCode = 1;
    console.error(ledger.error);
  } finally {
    writeLedger(ledger);
  }
}
