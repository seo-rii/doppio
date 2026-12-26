import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {browserInputInventory} from './java_compatibility_browser.mjs';
import {checkBootstrap, checkInventory, checkResult, inventory, assertParserLedger} from './java_classfile_parser_test.mjs';

test('browser replay requires the full bootstrap inventory, including newly added files', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'classfile-parser-inventory-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  fs.writeFileSync(path.join(directory, 'first'), 'a');
  const {files, sha256} = browserInputInventory(directory);
  const asset = {path: directory, files, sha256};
  checkBootstrap(asset, directory);
  assert.throws(() => checkBootstrap({...asset, files: []}, directory));
  fs.writeFileSync(path.join(directory, 'second'), 'b');
  assert.throws(() => checkBootstrap(asset, directory));
});

test('C7e2 requires the two distinct probes and all three hosts in order', () => {
  const ledger = inventory();
  checkInventory(ledger);
  assert.deepEqual(ledger.results.map(row => row.name), ['ClassFileParserRegression', 'ClassFileLegacyCounters']);
  assert.throws(() => assertParserLedger(ledger));
  for (const change of [
    value => value.results.reverse(),
    value => value.results.pop(),
    value => value.results[1].executions.shift(),
    value => value.results[0].executions[1].host = 'native',
    value => value.results[0].executions.push({host: 'chromium'}),
    value => value.officialGate = false,
    value => value.release = 21,
    value => value.completeJavaSe = true,
    value => value.completeClassFileApi = true
  ]) {
    const copy = structuredClone(ledger);
    change(copy);
    assert.throws(() => checkInventory(copy));
  }
});

test('a host must finish the exact invocation with no errors or partial output', () => {
  const command = ['chromium', 'Doppio.VM.CLI', '-cp', '/classes', 'classes.modern_test.ClassFileParserRegression'];
  const good = {command, cwd: '/work', timeoutMs: 60000, exitCode: 0, status: 'passed',
    timedOut: false, outputLimitExceeded: false, signal: null, error: null, stderr: '', browserErrors: []};
  const check = changes => checkResult({...good, ...changes}, command, '/work', 60000);
  check({});
  for (const mutation of [{command: command.slice(1)}, {cwd: '/'}, {timeoutMs: 61000}, {exitCode: 1},
    {status: 'not-run'}, {timedOut: true}, {signal: 'SIGTERM'}, {error: 'spawn'}, {outputLimitExceeded: true},
    {stderr: 'warning'}, {browserErrors: ['page error']}]) assert.throws(() => check(mutation));
});
