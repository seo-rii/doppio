import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(here));
const main = 'classes.modern_test.SequencedRegression';
const source = path.join(root, 'classes/modern_fixture/SequencedRegression.java');
const runner = path.join(root, 'build/release-cli/console/runner.js');
const filename = path.join(root, 'build/java-sequenced-collections-results.json');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fileHash = file => sha(fs.readFileSync(file));
const sourceHash = 'b2612a5c4c37e5bf038486304b7ccd078fef00c3ecb800b41fdff2629bcd5e5a';
// File name, byte count and SHA-256 for stock javac --release 21 and 25 respectively.
const driverFiles = [
  ['SequencedRegression$Deques.class',2183,
    '2c32190edee6d37a91526fd34c0c3f0e068cc03390b7cc25260624c5b04b47bc',
    'aa433bf90fcc77b3058ec9f4863c5faeef0142c3638157219dd8505c10fc9a7f'],
  ['SequencedRegression$Linked.class',2203,
    '9ad3a3457215893cd11d144b8c91da2b7d5f716981e0e563751acbee0db81921',
    '513ddc1f1f658e8e046a4268ec4f9b4b5de0f2c4266e89ce0d91e447b14abe7d'],
  ['SequencedRegression$Lists.class',3449,
    '19c706cdede6ad651009f54ab52d65bf0f7a7a3feeb5e75cefe1dbfb34f98ea2',
    'e10f13e77ddd5937117e4b617e3acfb975340721929e23ca4be5ee1cf791188f'],
  ['SequencedRegression$Maps.class',3831,
    'cebb9cc89ac64cfe831cb3fe3a936d2f2a0d6ddda9ef88dcba8a9e8da7d4c0ca',
    'ec6b5251304b24b8c41fd9219bd0a45aab72c3ecd9c899a485dc203a738b567e'],
  ['SequencedRegression$Readonly.class',5996,
    '401d651cae2dcf78c5f3a0793e96de38aec4d79e5e61272414a1be7442f5791b',
    'e17468d49ce930be9bf7b01bc6d4a8fd426006647fbdc5117b5e44b112a150c7'],
  ['SequencedRegression$Sets.class',2460,
    '5a4e665f6c9fd69377f0b444e5e760fcd964a660cd2200c290b5e02ad0323f0b',
    '5057c8de60dd1911655af25c53bbbb444232740ce53122857d519feed765590e'],
  ['SequencedRegression$Sorted.class',4510,
    'a9c9655eaa7ac21c8c6fc09f5cdae186f44d26a0411b835b5e3bb10586f5771b',
    'f5c682aca5c7392357591b422a81885b1bbbe459a16f2be42bf923881e39065a'],
  ['SequencedRegression$Views.class',4305,
    '1d64361b7844626f30397a44a36cdccc9aece390ea80e7c10c83b118a7a9db0c',
    'f372a1659f02e50b7ed9cc252dd1cb9e037cd711ec7789f5b1da770f5829adad'],
  ['SequencedRegression.class',5415,
    '0a755e00b3d9a785d72249f01e026e103653663c279a4d9c757fe92e1a3318b4',
    '3b04b9a5576729e475216a27cd3078450b9f4421f6cdf45dbe76b9edd1ef2d83']
];
const releases = [21,25];
const hosts = ['native','node','chromium'];
const expected = {
  list:'LIST|reverse=live|random=true|iterator=write-through|sublist=clear|immutable=3',
  deque:'DEQUE|reverse=live|occurrence=first|descending=remove|empty=true',
  linked:'LINKED|bridges=list,deque,collection|indexed=remove|empty=true',
  sorted:'SORTED|range=live|ordered=true|positioning=unsupported|empty=true',
  set:'SET|duplicate=repositioned|identity=original|null=removed|iterator=write-through',
  map:'MAP|reverse=live|snapshot=detached|null=preserved|poll=ordered',
  views:'VIEWS|keys=live|values=reverse-duplicate|entry=setValue|add=unsupported|empty=true',
  readonly:'READONLY|live=3|mutations=10|entries=protected'
};
const groups = Object.keys(expected);
const inventory = releases.flatMap(release => groups.flatMap(group =>
  hosts.map(host => ({release, group, host}))));
const limits = {native: 30000, node: 60000, chromium: 60000, javac: 60000};
const flags = {
  allSequencedCollections:false, fullListContract:false, fullDequeContract:false,
  fullSetContract:false, fullMapContract:false, completeJavaSe:false
};

export function validateMode(args) {
  assert.deepEqual(args, ['--browser'], 'E1 requires the complete native, Node and Chromium inventory');
}

export function createLedger() {
  return {schemaVersion: 1, phaseId: 'E1', packageId:'LIB-001', officialGate: true, status: 'running',
    scope: 'Selected sequenced collection, live view, mutation and exception effects',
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
  const files = driverFiles.map(([name,size,hash21,hash25]) => ({
    path:'classes/modern_test/'+name, size, major:release+44, minor:0, sha256:release===21?hash21:hash25
  }));
  const entries = [['classes','directory'], ['classes/modern_test','directory'],
    ...files.map(file => [file.path,'file',false,file.sha256])];
  return {files,treeSha256:sha(JSON.stringify(entries))};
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

// Each execution was checked against the pinned report. Compare each pair of
// hosted observations to this run's stock oracle too, keeping releases separate.
export function checkComparisons(cells) {
  assert.deepEqual(cells.map(({release,group,host}) => ({release,group,host})),inventory);
  for (let i = 0; i < cells.length; i += hosts.length) {
    const native = cells[i];
    assert.deepEqual(native.outcomes,[{id:native.group,observed:expected[native.group]}]);
    for (const cell of cells.slice(i,i+hosts.length)) {
      assert.equal(cell.status,'passed');
      assert.deepEqual(cell.outcomes,native.outcomes);
      assert.equal(cell.treeSha256,native.treeSha256);
    }
  }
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
  checkComparisons(ledger.executions);
  let outcomes = 0;
  for (const cell of ledger.executions) {
    assert.equal(cell.status, 'passed');
    assert.equal(cell.error, undefined);
    const compiled = ledger.compilations.find(c => c.release === cell.release);
    assert.deepEqual(cell.outcomes, checkExecution(cell, compiled));
    assert.equal(cell.treeSha256, compiled.treeSha256);
    outcomes += cell.outcomes.length;
  }
  assert.equal(outcomes, 48);
  assert.deepEqual(ledger.summary, {cells: 48, passed: 48, outcomes: 48});
}

function inputDigests() {
  assert.equal(fileHash(source), sourceHash, 'Unexpected sequenced collections fixture source');
  const relative = ['classes/modern_fixture/SequencedRegression.java', 'ci/java_sequenced_collections_test.mjs',
    'ci/java_sequenced_collections_contract_test.mjs', 'ci/java_compatibility_toolchains.lock.json',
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
    assert.equal(JSON.parse(fs.readFileSync(filename)).phaseId, 'E1');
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
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-sequenced-collections-'));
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
    console.log('PASS E1 sequenced collections, 48 cells and 48 outcomes');
  } catch (error) {
    ledger.status = 'failed';
    ledger.error = error.stack;
    process.exitCode = 1;
    console.error(ledger.error);
  } finally {
    writeLedger(ledger);
  }
}
