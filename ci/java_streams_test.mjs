import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(here));
const common = 'StreamContracts';
const gatherer = 'GathererContracts';
const sourcePath = driver => 'classes/modern_fixture/' + driver + '.java';
const mainClass = driver => 'classes.modern_test.' + driver;
const runner = path.join(root, 'build/release-cli/console/runner.js');
const filename = path.join(root, 'build/java-streams-results.json');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fileHash = file => sha(fs.readFileSync(file));
const sources = {
  [common]:'383cf5d432e2e5de4c31098742df5c7f8b56d4407054b62c91ccc9f58a72a5c9',
  [gatherer]:'88ccccd9528a32c6e0ac00d49fc01cf4acf0086b0c82c70f2edc77f59547e6af'
};
// Keep Java 25's final Gatherer API off the Java 21 source and class paths.
const driverTrees = {
  '21/StreamContracts': {
    treeSha256:'5bee0b2c68b7e701c7b2ee418cfab5c1e84bd3dc6f3838f5b2ee687deb99c666',
    files:[{path:'classes/modern_test/StreamContracts.class',size:19424,major:65,minor:0,
      sha256:'613c410c9175e663bdd5c7de48e626b740ae316a619c878aed18db8da9c96876'}]
  },
  '25/StreamContracts': {
    treeSha256:'c697b8fe5b11e493cea507ae49acbc884ff29196e624e83e8bc662efc9f8ed6f',
    files:[{path:'classes/modern_test/StreamContracts.class',size:19409,major:69,minor:0,
      sha256:'ed15c00657a2978d5c980b394f1526a57cb18f45bdeb52860f1cde5664e618bb'}]
  },
  '25/GathererContracts': {
    treeSha256:'1b7464a5306c3dd97c498deae9c81f19a064210bf8856f0def415a4fb3449166',
    files:[{path:'classes/modern_test/GathererContracts.class',size:8449,major:69,minor:0,
      sha256:'27a6ceea32da6e6fe120daa2fd45d2d922ef661a6ef5f8871f6708dc6f684b5e'}]
  }
};
const releases = [21,25];
const hosts = ['native','node','chromium'];
const streamGroups = ['pipeline','shortcircuit','close','collector','characteristics','splitting','parallel'];
const plans = [
  ...releases.map(release => ({release,driver:common,groups:streamGroups})),
  {release:25,driver:gatherer,groups:['builtins','lifecycle']}
];
const expected = {
  pipeline:'PIPELINE|reverse=live|distinct=first|mapMulti=4|null=2|frozen=true|unordered=3',
  shortcircuit:'SHORT|prefix=5|result=true|limit0=0|reuse=rejected',
  close:'CLOSE|primary=identical|suppressed=inner,outer|nested=once|terminal=kept-open',
  collector:'COLLECTOR|combiner=ordered|groups=3|filtered=empty|finished=4|closed=2',
  characteristics:'CHARACTERISTICS|common=CONCURRENT,UNORDERED|mixed=empty|identity=false|sum=3',
  splitting:'SPLITTING|concat=4|subsized=true|unordered=preserved',
  parallel:'PARALLEL|even=32|ordered=true|first=7',
  builtins:'BUILTINS|fixed=3,2|sliding=2|emptyFold=7|composed=1,3,6|immutable=true',
  lifecycle:'LIFECYCLE|initialize=2|integrate=3|finish=2|close=1|failure=identical'
};
const inventory = plans.flatMap(({release,driver,groups}) => groups.flatMap(group =>
  hosts.map(host => ({release,driver,group,host}))));
const limits = {native:30000,node:60000,chromium:60000,javac:60000};
const flags = {
  fullStreamSupport:false, fullCollectorSupport:false, fullGathererSupport:false,
  parallelWorkDistribution:false, hostParallelExecution:false, completeJavaSe:false
};

export function validateMode(args) {
  assert.deepEqual(args, ['--browser'], 'E2 requires the complete native, Node and Chromium inventory');
}

export function createLedger() {
  return {schemaVersion: 1, phaseId: 'E2', packageId:'LIB-002', officialGate: true, status: 'running',
    scope: 'Selected pipeline, close, collector, spliterator, parallel result and Java 25 gatherer effects',
    broaderClaims: {...flags}, fixtureSha256: {...sources}, compilations: [],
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
  assert.ok(Object.hasOwn(expected,group));
  const lines = output.replaceAll('\r\n','\n').split('\n');
  assert.deepEqual(lines,[expected[group],'']);
  return [{id:group,observed:lines[0]}];
}

export function checkExecution(cell, compilation) {
  const {host,group,release,driver,result} = cell;
  assert.ok(inventory.some(c => c.host===host && c.release===release && c.driver===driver && c.group===group));
  assert.equal(compilation.release,release);
  assert.equal(compilation.driver,driver);
  assertSuccess(result, limits[host]);
  const prefix = host === 'native' ? [path.join(compilation.home, 'bin/java'), '-XX:-UsePerfData', '-Xverify:all'] :
    host === 'chromium' ? ['chromium', 'Doppio.VM.CLI'] :
    [process.execPath, '--no-deprecation', runner];
  assert.deepEqual(result.command, [...prefix, '-cp', host === 'chromium' ? '/classes' : compilation.output, mainClass(driver), group]);
  assert.equal(result.cwd, host === 'chromium' ? '/work' : path.dirname(compilation.output));
  if (host === 'chromium') assert.deepEqual(result.browserErrors, []);
  return parseOutcomes(group, result.stdout);
}

function compilerArgs(record) {
  return ['--release', String(record.release), '-encoding', 'UTF-8', '-proc:none', '-g', '-parameters',
    '-sourcepath', record.empty, '-classpath', record.empty, '-d', record.output, path.join(root,sourcePath(record.driver))];
}

export function driverInventory(release,driver) {
  assert.ok(plans.some(p => p.release===release && p.driver===driver));
  return structuredClone(driverTrees[release+'/'+driver]);
}

export function checkCompilation(record) {
  const {files,treeSha256} = driverInventory(record.release,record.driver);
  assertSuccess(record.result,limits.javac);
  assert.equal(record.result.stdout,'');
  assert.deepEqual(record.result.command,[path.join(record.home,'bin/javac'),...compilerArgs(record)]);
  assert.equal(record.result.cwd,path.dirname(record.output));
  assert.deepEqual(record.files,files,'Original javac driver files, sizes, hashes and class headers');
  assert.equal(record.treeSha256,treeSha256);
}

export function checkLedger(ledger, initial = false) {
  const contract = createLedger();
  for (const key of ['schemaVersion','phaseId','packageId','officialGate','broaderClaims','scope','fixtureSha256']) {
    assert.deepEqual(ledger[key], contract[key]);
  }
  assert.deepEqual(ledger.executions.map(({release,driver,group,host}) => ({release,driver,group,host})), inventory);
  if (initial) return assert.deepEqual(ledger, contract);
  assert.equal(ledger.status, 'passed');
  assert.deepEqual(ledger.compilations.map(r => [r.release,r.driver]),plans.map(p => [p.release,p.driver]));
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
  checkComparisons(ledger.executions,ledger.compilations);
  assert.deepEqual(ledger.summary,{cells:48,passed:48,outcomes:48});
}

// Check the complete matrix against both the fixed expectations and the actual
// same-release oracle. The parallel group only constrains encounter order and results.
export function checkComparisons(cells,compilations) {
  assert.deepEqual(cells.map(({release,driver,group,host}) => ({release,driver,group,host})),inventory);
  for (let i=0; i<cells.length; i+=hosts.length) {
    const native=cells[i];
    const compiled=compilations.find(c => c.release===native.release && c.driver===native.driver);
    assert.ok(compiled);
    for (const cell of cells.slice(i,i+hosts.length)) {
      assert.equal(cell.status,'passed');
      assert.equal(cell.error,undefined);
      assert.equal(cell.treeSha256,compiled.treeSha256);
      assert.deepEqual(cell.outcomes,checkExecution(cell,compiled));
      assert.deepEqual(cell.outcomes,native.outcomes);
    }
  }
}

function inputDigests() {
  for (const [driver,hash] of Object.entries(sources)) assert.equal(fileHash(path.join(root,sourcePath(driver))),hash,driver);
  const relative = [sourcePath(common), sourcePath(gatherer), 'ci/java_streams_test.mjs',
    'ci/java_streams_contract_test.mjs', 'ci/java_compatibility_toolchains.lock.json',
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
    assert.equal(JSON.parse(fs.readFileSync(filename)).phaseId, 'E2');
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
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-streams-'));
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
        assert.deepEqual(inspectClassFiles(r.output,r.release,mainClass(r.driver)),r.files);
        assert.equal(treeDigest(r.output),r.treeSha256);
      }
      return session.verifyIntegrity();
    };
    for (const {release,driver} of plans) {
      const main = mainClass(driver);
      integrity();
      const home = ledger.toolchains.find(t => t.feature === release).home;
      const directory = path.join(scratch, String(release),driver);
      const output = path.join(directory,'classes');
      fs.mkdirSync(output, {recursive:true});
      const compiled = {release,driver,home,output,empty};
      ledger.compilations.push(compiled);
      writeLedger(ledger);
      compiled.result = await runCommand(path.join(home,'bin/javac'), compilerArgs(compiled),
        {cwd:directory,timeoutMs:limits.javac});
      writeLedger(ledger);
      assertSuccess(compiled.result,limits.javac);
      compiled.files = inspectClassFiles(output, release, main);
      compiled.treeSha256 = treeDigest(output);
      checkCompilation(compiled);
      for (const cell of ledger.executions.filter(c => c.release===release && c.driver===driver)) {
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
    console.log('PASS E2 selected stream contracts, 48 cells and 48 outcomes');
  } catch (error) {
    ledger.status = 'failed';
    ledger.error = error.stack;
    process.exitCode = 1;
    console.error(ledger.error);
  } finally {
    writeLedger(ledger);
  }
}
