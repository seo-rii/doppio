import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {assertCounterOutput, COUNTER_IDS} from './classfile_counter_cases.mjs';
import {compileClassFileMetadata, runClassFileMetadataGuest} from './compile_classfile_metadata.cjs';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {validateToolchains} from './run_java_compatibility.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const className = 'classes.modern_test.ClassFileLegacyCounters';
let temporary, diagnostic, callerHash, native, outcomes;

function checked(command, args, cwd = root, timeout = 60000) {
  const result = spawnSync(command, args, {cwd, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024});
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, (result.stderr || result.stdout).slice(-6000));
  return result;
}

before(() => {
  const bytes = fs.readFileSync(path.join(root, 'ci/java_compatibility_toolchains.lock.json'));
  const lock = JSON.parse(bytes);
  const marker = JSON.parse(fs.readFileSync(path.join(root, 'build/java-compatibility-toolchains/toolchains.json')));
  const [{home}] = validateToolchains(marker, lock, createHash('sha256').update(bytes).digest('hex'), [25]);
  assert.equal(treeDigest(home), lock.toolchains.find(tool => tool.feature === 25).treeSha256);
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-counter-contract-'));
  diagnostic = path.join(temporary, 'caller');
  const empty = path.join(temporary, 'empty');
  fs.mkdirSync(empty); fs.mkdirSync(diagnostic);
  checked(path.join(home, 'bin/javac'), ['--release', '25', '-g', '-parameters', '-encoding', 'UTF-8',
    '-proc:none', '-sourcepath', empty, '-classpath', empty, '-d', diagnostic,
    'ci/ClassFileLegacyCounters.java', 'classes/modern_fixture/classfile/ClassFileSupport.java']);
  callerHash = treeDigest(diagnostic);
  const folder = path.join(diagnostic, 'classes/modern_test');
  assert.deepEqual(fs.readdirSync(folder).sort(), ['ClassFileLegacyCounters.class', 'ClassFileSupport.class']);
  for (const name of fs.readdirSync(folder)) assert.equal(fs.readFileSync(path.join(folder, name)).readUInt32BE(4), 69);
  const result = checked(path.join(home, 'bin/java'), ['-XX:-UsePerfData', '-Xverify:all', '-cp', diagnostic, className]);
  assert.equal(result.stderr, '');
  native = result.stdout;
  outcomes = assertCounterOutput(native, {native: true});
  assert.equal(treeDigest(diagnostic), callerHash);
});
after(() => { if (temporary) fs.rmSync(temporary, {recursive: true, force: true}); });

test('stock Java 25 and fresh facade agree on all 22 counter packets from one unmodified caller', () => {
  assert.equal(COUNTER_IDS.length, 22);
  assert.equal(new Set(COUNTER_IDS).size, 22);
  assert.deepEqual(outcomes.map(row => row.id), COUNTER_IDS);
  const output = path.join(temporary, 'compiled'), support = path.join(temporary, 'support');
  fs.mkdirSync(output); fs.mkdirSync(support);
  compileClassFileMetadata({root, classlib: path.join(root, 'classes/modern_classlib'), output, support, checked});
  const result = runClassFileMetadataGuest({root, output, diagnostic, className, checked,
    requiredPackages: ['java/lang/classfile', 'java/lang/classfile/instruction', 'java/lang/classfile/constantpool']});
  assert.equal(result.stderr, '');
  assert.equal(treeDigest(diagnostic), callerHash);
  assert.deepEqual(assertCounterOutput(result.stdout), outcomes);
});

test('omitted, extra, reordered and noncanonical counter evidence fails closed', () => {
  const lines = native.split('\n');
  for (const changed of [lines.slice(2).join('\n'), native + native, native.trimEnd(),
    [lines[2], lines[3], lines[0], lines[1], ...lines.slice(4)].join('\n'),
    native.replace('CF_ARTIFACT|after-return|after-return|', 'CF_ARTIFACT|after-return|after-return| '),
    native.replace('CASE|after-return|0/0/7', 'CASE|after-return|0/301/7')]) {
    assert.notEqual(changed, native);
    assert.throws(() => assertCounterOutput(changed));
  }
});

function rejectMutation(id, mutate) {
  const lines = native.split('\n'), index = lines.findIndex(line => line.startsWith('CF_ARTIFACT|' + id + '|'));
  assert.ok(index >= 0);
  const fields = lines[index].split('|'), bytes = Buffer.from(fields[3], 'base64');
  const layout = readStructureLayout(bytes);
  mutate(bytes, layout.methods.entries[0].code, layout);
  fields[3] = bytes.toString('base64');
  assert.notEqual(fields.join('|'), lines[index]);
  lines[index] = fields.join('|');
  assert.throws(() => assertCounterOutput(lines.join('\n')), id);
}

test('unchanged summaries cannot conceal version, receiver or counter changes in returned arrays', () => {
  rejectMutation('fallback', bytes => bytes.writeUInt16BE(49, 6));
  rejectMutation('parameters', (bytes, _, layout) => bytes.writeUInt16BE(9, layout.methods.entries[0].start));
  rejectMutation('after-return', (bytes, code) => bytes.writeUInt16BE(301, code.body + 2));
  rejectMutation('subroutine', (bytes, code) => bytes.writeUInt16BE(1, code.body));
  rejectMutation('live-overflow', (bytes, code) => bytes.writeUInt16BE(65535, code.body + 2));
  rejectMutation('stack-overflow', (bytes, code) => bytes.writeUInt16BE(256, code.body));
});

test('counter agreement requires the exact operands, jumps, exception ranges and supplied frame', () => {
  rejectMutation('dead-overflow', (bytes, code) => bytes[code.instructionsOffset + 5] ^= 1);
  rejectMutation('live-ret-overflow', (bytes, code) => bytes[code.instructionsOffset + 3] ^= 1);
  rejectMutation('after-goto', (bytes, code) => bytes[code.instructionsOffset + 2] ^= 1);
  rejectMutation('stack-overflow', (bytes, code) => bytes[code.instructionsOffset + 258] ^= 1);
  rejectMutation('handler', (bytes, code) => bytes[code.handlersOffset + 1] ^= 1);
  rejectMutation('frame', (bytes, code) => bytes[code.attributes.entries[0].end - 1] ^= 1);
});
