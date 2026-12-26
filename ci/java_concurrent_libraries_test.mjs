import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(here));
const common = 'ConcurrentRegression';
const scoped = 'ScopedValueRegression';
const sourcePath = driver => 'classes/modern_fixture/' + driver + '.java';
const mainClass = driver => 'classes.modern_test.' + driver;
const runner = path.join(root, 'build/release-cli/console/runner.js');
const filename = path.join(root, 'build/java-concurrent-libraries-results.json');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fileHash = file => sha(fs.readFileSync(file));
const sources = {
  [common]:'892940913624ad9af850e5ed4d345e4cf41f20777a68419a4365f73f748cec6b',
  [scoped]:'4f2c44d5dd006f3ec5e2c760ca9415e44cfdbf4f411d8137ea6ea5525f05a673'
};
// Separate trees keep the Java 25-only ScopedValue fixture off the Java 21 class path.
const driverTrees = {
  '21/ConcurrentRegression': {
    treeSha256:'14a185dd31f781c5a58a0e7e5ac6a60306b24082ba5b5a6eab93c75e4c749fe2',
    files:[
      {path:'classes/modern_test/ConcurrentRegression$Probe.class',size:2331,major:65,minor:0,
        sha256:'06b2d3e2b61caede031f71fa8d2db883b33b7ae60297c0fae1a76ba555caa778'},
      {path:'classes/modern_test/ConcurrentRegression$Pump.class',size:1172,major:65,minor:0,
        sha256:'ffe71523ce674f5eb44ad2e1a2005adcdc45b2ac91ff94bc8a9e4943469a0b6a'},
      {path:'classes/modern_test/ConcurrentRegression.class',size:10655,major:65,minor:0,
        sha256:'1cbd505714b2f5702cfc3da4b99995036ce31c356fb4d90ecd34198f522f0ee8'}
    ]
  },
  '25/ConcurrentRegression': {
    treeSha256:'76a96bf0ff84971ba96fcf827f5e935b689b1e2b958fdaf24314279b34b72305',
    files:[
      {path:'classes/modern_test/ConcurrentRegression$Probe.class',size:2331,major:69,minor:0,
        sha256:'252bac9ce9ed3eb1a2335e2cd8c4be5667d60f533507ee3b432a31c5dfdfc8ab'},
      {path:'classes/modern_test/ConcurrentRegression$Pump.class',size:1172,major:69,minor:0,
        sha256:'e0397865a6424462a0c96e3ff300789942b34f49d5a5496f0d3f2af4e13d4893'},
      {path:'classes/modern_test/ConcurrentRegression.class',size:10655,major:69,minor:0,
        sha256:'c51d2c50ac24a92ecd91acfec8b9af7ac4c15827a09cc855a9d63e241de32fbf'}
    ]
  },
  '25/ScopedValueRegression': {
    treeSha256:'fc931f97d69c27429ef666047dce4f302ec9fd31ff5bd740a0ec8ce0a9318ed7',
    files:[
      {path:'classes/modern_test/ScopedValueRegression.class',size:11864,major:69,minor:0,
        sha256:'491752e69d373cd9f0827cefad40e2c414f314c5edafa9e157e4d3cdc48840ab'}
    ]
  }
};
const releases = [21,25];
const hosts = ['native','node','chromium'];
const plans = [
  {release:21,driver:common,groups:['executor','flow','terminal']},
  {release:25,driver:common,groups:['executor','flow','terminal']},
  {release:25,driver:scoped,groups:['scoped']}
];
const expected = {
  executor:['EXECUTOR|worker=distinct|value=identical|cause=identical|cancelled=2|rejected=1'],
  flow:['FLOW|delivered=3|dropped=1|cancelled=1|completed=1'],
  terminal:['TERMINAL|invalid=2|exception=identical|late=1|consume=cancelled'],
  scoped:[
    'SCOPED|unbound|fallback=identity|missing=NoSuchElementException',
    'SCOPED|null|bound=true|fallbackCalls=0|nullArguments=rejected',
    'SCOPED|composition|keys=2|latest=inner|result=identity|restored=true',
    'SCOPED|failure|checked=identical|error=identical|restored=true',
    'SCOPED|isolation|inherited=false|carrier=reused|parent=restored'
  ]
};
const inventory = plans.flatMap(({release,driver,groups}) => groups.flatMap(group =>
  hosts.map(host => ({release,driver,group,host}))));
const limits = {native:30000,node:60000,chromium:60000,javac:60000};
const flags = {
  fullExecutorSupport:false, fullPublisherSupport:false, fullScopedValueSupport:false,
  fullConcurrentLibrarySupport:false, hostParallelExecution:false, completeJavaSe:false
};
const argumentsFor = group => group==='scoped' ? [] : [group];

export function validateMode(args) {
  assert.deepEqual(args, ['--browser'], 'D3 requires the complete native, Node and Chromium inventory');
}

export function createLedger() {
  return {schemaVersion: 1, phaseId: 'D3', packageId:'LIB-003', officialGate: true, status: 'running',
    scope: 'Selected executor, future, publisher and Java 25 scoped-value effects',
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
  const effects = expected[group];
  const trailer = group==='scoped' ? ['SCOPED_VALUE_OK|5'] : [];
  assert.deepEqual(lines,[...effects,...trailer,'']);
  return effects.map(observed => ({id:group==='scoped' ? observed.split('|')[1] : group,observed}));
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
  assert.deepEqual(result.command, [...prefix, '-cp', host === 'chromium' ? '/classes' : compilation.output, mainClass(driver), ...argumentsFor(group)]);
  assert.equal(result.cwd, host === 'chromium' ? '/work' : path.dirname(compilation.output));
  if (host === 'chromium') assert.deepEqual(result.browserErrors, []);
  return parseOutcomes(group, result.stdout);
}

function compilerArgs(record) {
  return ['--release', String(record.release), '-encoding', 'UTF-8', '-proc:none', '-g',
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
  let outcomes = 0;
  for (const cell of ledger.executions) {
    assert.equal(cell.status, 'passed');
    assert.equal(cell.error, undefined);
    const compiled = ledger.compilations.find(c => c.release===cell.release && c.driver===cell.driver);
    assert.deepEqual(cell.outcomes, checkExecution(cell, compiled));
    assert.equal(cell.treeSha256, compiled.treeSha256);
    outcomes += cell.outcomes.length;
  }
  assert.equal(outcomes, 33);
  assert.deepEqual(ledger.summary, {cells: 21, passed: 21, outcomes: 33});
}

function inputDigests() {
  for (const [driver,hash] of Object.entries(sources)) assert.equal(fileHash(path.join(root,sourcePath(driver))),hash,driver);
  const relative = [sourcePath(common), sourcePath(scoped), 'ci/java_concurrent_libraries_test.mjs',
    'ci/java_concurrent_libraries_contract_test.mjs', 'ci/java_compatibility_toolchains.lock.json',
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
    assert.equal(JSON.parse(fs.readFileSync(filename)).phaseId, 'D3');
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
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-concurrent-libraries-'));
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
            await session.execute({classesPath:output,mainClass:main,arguments:argumentsFor(group),standardInput:'',timeoutMs:limits[host]}) :
            await runCommand(host === 'native' ? path.join(home,'bin/java') : process.execPath,
              [...(host === 'native' ? ['-XX:-UsePerfData','-Xverify:all'] : ['--no-deprecation',runner]),
                '-cp', output, main, ...argumentsFor(group)],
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
    console.log('PASS D3 selected concurrent libraries, 21 cells and 33 outcomes');
  } catch (error) {
    ledger.status = 'failed';
    ledger.error = error.stack;
    process.exitCode = 1;
    console.error(ledger.error);
  } finally {
    writeLedger(ledger);
  }
}
