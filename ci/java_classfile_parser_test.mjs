import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {inspectClassFiles, runCommand, runtimeSnapshot, validateToolchains} from './run_java_compatibility.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {chromium} from 'playwright';
import {browserInputInventory, createBrowserSession} from './java_compatibility_browser.mjs';
import {assertParserOutput} from './classfile_parser_cases.mjs';
import {assertCounterOutput} from './classfile_counter_cases.mjs';

const file = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(file), '..');
const fromRoot = name => path.join(root, name);
const runner = fromRoot('build/release-cli/console/runner.js');
const lockPath = 'ci/java_compatibility_toolchains.lock.json';
const markerPath = 'build/java-compatibility-toolchains/toolchains.json';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = name => sha(fs.readFileSync(name));
const hosts = ['native', 'node', 'chromium'];
const groups = [
  {name: 'ClassFileParserRegression', check: assertParserOutput, count: 127},
  {name: 'ClassFileLegacyCounters', check: assertCounterOutput, count: 22}
];
const sources = [...groups.map(group => 'ci/' + group.name + '.java'),
  'classes/modern_fixture/classfile/ClassFileSupport.java'].map(fromRoot);
const compiledNames = [...groups.map(group => group.name), 'ClassFileSupport']
  .map(name => 'classes/modern_test/' + name + '.class').sort();
// Pinned javac 25 --release 25, -g -parameters, no classfile rewriting.
const driverDigests = [
  '432ace60de053d0fa8ecada36ba4c90740c7ab3fd2fff9347c664ac776ee719e',
  'c08fd04a96c663ca9a09e6328d67697ab70844ee53b147abce8bac61d7c1c014',
  '38bd673571d0c0f422e593df88161345458a50189cca6ffc932cc6be224d1c2a'
];

function inputs() {
  const files = [...sources, process.execPath, file, ...[lockPath, markerPath, 'package.json', 'yarn.lock',
    '.github/workflows/modern-java.yml', 'ci/run_java_compatibility.mjs', 'ci/prepare_java_compatibility_toolchains.mjs',
    'ci/java_compatibility_browser.mjs', 'ci/classfile_parser_cases.mjs', 'ci/classfile_counter_cases.mjs',
    'ci/java_classfile_parser_contract_test.mjs', 'ci/classfile_parser_contract_test.mjs',
    'ci/classfile_counter_contract_test.mjs'].map(fromRoot)];
  return files.map(path => ({path, sha256: hash(path)}));
}

function revision() {
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
  assert.equal(git('status', '--porcelain=v1', '--untracked-files=no'), '', 'A clean tracked checkout is required');
  return git('rev-parse', '--verify', 'HEAD');
}

function toolchain() {
  const lock = JSON.parse(fs.readFileSync(fromRoot(lockPath)));
  const marker = JSON.parse(fs.readFileSync(fromRoot(markerPath)));
  validateToolchains(marker, lock, hash(fromRoot(lockPath)), [21, 25]);
  const jdk = marker.toolchains.find(entry => entry.feature === 25);
  const treeSha256 = treeDigest(jdk.home);
  assert.equal(treeSha256, lock.toolchains.find(entry => entry.feature === 25).treeSha256);
  return {...jdk, treeSha256};
}

function compileCommand(home, cwd) {
  const empty = path.join(cwd, 'empty');
  return [path.join(home, 'bin/javac'), '--release', '25', '-encoding', 'UTF-8', '-proc:none', '-g', '-parameters',
    '-sourcepath', empty, '-classpath', empty, '-d', path.join(cwd, 'classes'), ...sources];
}

export function checkResult(result, command, cwd, timeoutMs) {
  assert.deepEqual(result.command, command);
  assert.equal(result.cwd, cwd);
  assert.equal(result.timeoutMs, timeoutMs);
  assert.equal(result.status, 'passed');
  assert.equal(result.exitCode, 0);
  for (const key of ['signal', 'error']) assert.equal(result[key], null, key);
  for (const key of ['timedOut', 'outputLimitExceeded']) assert.equal(result[key], false, key);
  assert.equal(result.stderr, '');
  if (command[0] === 'chromium') assert.deepEqual(result.browserErrors, []);
}

function invocation(host, group, home, cwd) {
  const main = 'classes.modern_test.' + group.name;
  const cp = path.join(cwd, 'classes');
  const command = host === 'native' ? [path.join(home, 'bin/java'), '-XX:-UsePerfData', '-Xverify:all', '-cp', cp, main] :
    host === 'node' ? [process.execPath, '--no-deprecation', runner, '-cp', cp, main] :
      ['chromium', 'Doppio.VM.CLI', '-cp', '/classes', main];
  return {command, main, cwd: host === 'chromium' ? '/work' : cwd, timeoutMs: host === 'native' ? 30000 : 60000};
}

function validateCell(cell, group, home, directory) {
  const {command, cwd, timeoutMs} = invocation(cell.host, group, home, directory);
  checkResult(cell.result, command, cwd, timeoutMs);
  const outcomes = group.check(cell.result.stdout.replaceAll('\r\n', '\n'), {native: cell.host === 'native'});
  assert.equal(outcomes.length, group.count);
  return outcomes;
}

export function checkInventory(ledger) {
  assert.equal(ledger.schemaVersion, 1);
  assert.equal(ledger.phaseId, 'C7e2');
  assert.equal(ledger.officialGate, true);
  assert.equal(ledger.completeJavaSe, false);
  assert.equal(ledger.completeClassFileApi, false);
  assert.equal(ledger.release, 25);
  assert.deepEqual(ledger.results.map(row => row.name), groups.map(group => group.name));
  for (const row of ledger.results) assert.deepEqual(row.executions.map(cell => cell.host), hosts);
}

export function checkBootstrap(asset, directory) {
  const {files, sha256} = browserInputInventory(directory);
  assert.deepEqual(asset, {path: directory, files, sha256});
}

export function assertParserLedger(ledger) {
  checkInventory(ledger);
  assert.equal(ledger.status, 'passed');
  assert.equal(ledger.commit, revision());
  assert.equal(ledger.commitEnd, ledger.commit);
  assert.deepEqual(ledger.inputs, inputs());
  assert.deepEqual(ledger.runtime, runtimeSnapshot(root, runner));
  assert.deepEqual(ledger.toolchain, toolchain());
  assert.equal(ledger.browserIntegrity.status, 'verified');
  const paths = {runtime: fromRoot('build/release/doppio.js'), browserfs: fromRoot('node_modules/browserfs/dist/browserfs.min.js'),
    bootstrap: fromRoot('vendor'), chromiumExecutable: process.env.DOPPIO_CHROMIUM_EXECUTABLE || chromium.executablePath(),
    adapter: fromRoot('ci/java_compatibility_browser.mjs')};
  for (const [key, expected] of Object.entries(paths)) {
    const asset = ledger.browserProvenance[key];
    assert.equal(asset.path, expected);
    assert.equal(ledger.browserIntegrity[key + 'Sha256'], asset.sha256);
    if (key === 'bootstrap') checkBootstrap(asset, expected);
    else assert.equal(hash(expected), asset.sha256);
  }
  const {directory, toolchain: {home}} = ledger;
  assert.ok(path.isAbsolute(directory));
  checkResult(ledger.compile, compileCommand(home, directory), directory, 60000);
  assert.equal(ledger.compile.stdout, '');
  assert.deepEqual(ledger.classes.map(entry => entry.path), compiledNames);
  assert.deepEqual(ledger.classes.map(entry => entry.sha256), driverDigests);
  for (const entry of ledger.classes) {
    assert.equal(entry.major, 69);
    assert.equal(entry.minor, 0);
    assert.ok(entry.size > 8);
  }
  for (const [index, row] of ledger.results.entries()) {
    for (const cell of row.executions) {
      assert.equal(cell.status, 'passed');
      assert.deepEqual(cell.outcomes, validateCell(cell, groups[index], home, directory));
    }
  }
}

export function inventory() {
  return {schemaVersion: 1, phaseId: 'C7e2', release: 25, officialGate: true, completeJavaSe: false,
    completeClassFileApi: false, status: 'running', startedAt: new Date().toISOString(),
    results: groups.map(({name}) => ({name, executions: hosts.map(host => ({host, status: 'not-run'}))}))};
}

async function run(ledger, checkpoint) {
  ledger.commit = revision();
  ledger.inputs = inputs();
  ledger.runtime = runtimeSnapshot(root, runner);
  ledger.toolchain = toolchain();
  const {home} = ledger.toolchain;
  const directory = ledger.directory = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-parser-'));
  const output = path.join(directory, 'classes');
  let session;
  try {
    fs.mkdirSync(output);
    fs.mkdirSync(path.join(directory, 'empty'));
    const [javac, ...args] = compileCommand(home, directory);
    ledger.compile = await runCommand(javac, args, {cwd: directory, timeoutMs: 60000});
    checkResult(ledger.compile, [javac, ...args], directory, 60000);
    const inspect = () => inspectClassFiles(output, 25, 'classes.modern_test.' + groups[0].name);
    ledger.classes = inspect();
    assert.deepEqual(ledger.classes.map(entry => entry.path), compiledNames);
    assert.deepEqual(ledger.classes.map(entry => entry.sha256), driverDigests);
    session = await createBrowserSession({repoRoot: root});
    ledger.browserProvenance = session.provenance;
    const unchanged = () => {
      assert.deepEqual(inspect(), ledger.classes);
      assert.deepEqual(inputs(), ledger.inputs);
      assert.deepEqual(runtimeSnapshot(root, runner), ledger.runtime);
      ledger.browserIntegrity = session.verifyIntegrity();
    };
    for (const [index, row] of ledger.results.entries()) {
      for (const cell of row.executions) {
        unchanged();
        cell.status = 'running';
        checkpoint();
        try {
          const {command, main, cwd, timeoutMs} = invocation(cell.host, groups[index], home, directory);
          cell.result = cell.host === 'chromium' ?
            await session.execute({classesPath: output, mainClass: main, timeoutMs}) :
            await runCommand(command[0], command.slice(1), {cwd, timeoutMs});
          cell.outcomes = validateCell(cell, groups[index], home, directory);
          cell.status = 'passed';
        } catch (error) {
          cell.status = 'failed';
          cell.error = error.stack;
        }
        checkpoint();
        unchanged();
      }
    }
    ledger.commitEnd = revision();
    assert.ok(ledger.results.every(row => row.executions.every(cell => cell.status === 'passed')),
      'One or more parser or counter comparisons failed. Inspect the individual host results.');
    ledger.status = 'passed';
    assertParserLedger(ledger);
  } finally {
    try { await session?.close(); }
    finally { fs.rmSync(directory, {recursive: true, force: true}); }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === file) {
  assert.deepEqual(process.argv.slice(2), ['--browser']);
  const destination = fromRoot('build/java-classfile-parser-results.json');
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  assert.ok(fs.lstatSync(path.dirname(destination)).isDirectory());
  if (fs.existsSync(destination)) {
    const stat = fs.lstatSync(destination);
    assert.ok(stat.isFile() && stat.nlink === 1);
    checkInventory(JSON.parse(fs.readFileSync(destination)));
  }
  const ledger = inventory();
  const checkpoint = () => {
    const temporary = destination + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(ledger, null, 2) + '\n', {flag: 'wx', mode: 0o600});
    fs.renameSync(temporary, destination);
  };
  checkpoint();
  try { await run(ledger, checkpoint); }
  catch (error) {
    ledger.status = 'failed';
    ledger.error = error.stack;
    process.exitCode = 1;
    console.error(ledger.error);
  } finally {
    ledger.finishedAt = new Date().toISOString();
    checkpoint();
  }
}
