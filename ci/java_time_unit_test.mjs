import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {compareLibrary} from './java_library_comparison.mjs';

const {applyModernBootstrapOverlays} = createRequire(import.meta.url)('../build/release-cli/src/ClassLoader.js');
const owner = 'java/util/concurrent/TimeUnit';
const read = jar => execFileSync('unzip', ['-p', jar, owner + '.class']);
const stock = read('vendor/java_home/lib/rt.jar');
const copy = Buffer.from(stock);
const image = applyModernBootstrapOverlays('L' + owner + ';', stock);
assert.deepEqual(stock, copy);
assert.deepEqual(image, read('build/modern-bootstrap-overlay/modern-bootstrap.jar'));
const before = readStructureLayout(stock), after = readStructureLayout(image);
assert.equal(stock.readUInt16BE(before.flagsOffset), 0x4421);
assert.equal(image.readUInt16BE(after.flagsOffset), 0x4031);
assert.equal(after.fields.entries.length, before.fields.entries.length);
for (const [i, field] of before.fields.entries.entries()) {
  const retained = after.fields.entries[i];
  assert.deepEqual(image.subarray(retained.start, retained.end), stock.subarray(field.start, field.end));
}
assert.equal(after.methods.entries.some(m => m.flags & 0x400), false);
assert.equal(after.methods.entries.some(m => m.descriptor.includes('TimeUnit$1;')), false);
assert.equal(after.attributes.entries.some(attr => attr.name === 'InnerClasses'), false);
for (const old of before.methods.entries) {
  if (old.flags & 0x1000) continue;
  const current = after.methods.entries.find(m => m.name === old.name && m.descriptor === old.descriptor);
  assert.ok(current?.code, old.name + old.descriptor);
  assert.equal(current.flags, old.flags & ~0x400);
  if (['timedWait', 'timedJoin', 'sleep', 'values', 'valueOf', 'x', '<init>'].includes(old.name)) {
    assert.deepEqual(image.subarray(current.start, current.end), stock.subarray(old.start, old.end),
      'Keep SDK bytecode and attributes of ' + old.name);
  }
}

await compareLibrary({
  name: 'java-time-unit',
  phase: 'java.util.concurrent.TimeUnit',
  inventory: {UnitConversions: 5},
  only25: [],
  javaRelease: true,
  summary: {cells: 6, outcomes: 30}
});

// Run the SDK enum and its complete compiler-facing replacement on the same
// VM so timeout remainders can be compared without relying on host timers.
const marker = JSON.parse(readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const {home} = marker.toolchains.find(entry => entry.feature === 21);
const scratch = mkdtempSync(join(tmpdir(), 'doppio-timeunit-'));
try {
  const pkg = 'java/util/concurrent';
  const dir = name => join(scratch, name, pkg);
  for (const name of ['src', 'stock', 'overlay', 'check']) mkdirSync(dir(name), {recursive:true});
  const input = join(dir('src'), 'TimeUnitParity.java');
  copyFileSync('ci/TimeUnitParity.java', input);
  const options = {timeout:120000, maxBuffer:4 * 1024 * 1024};
  execFileSync(join(home, 'bin/javac'), ['-proc:none', '--patch-module', 'java.base=' + join(scratch, 'src'),
    '-d', join(scratch, 'check'), input], options);
  const copyClass = (folder, jar, name) => writeFileSync(join(dir(folder), name + '.class'),
    execFileSync('unzip', ['-p', jar, pkg + '/' + name + '.class'], options));
  for (const suffix of ['', '$1', '$2', '$3', '$4', '$5', '$6', '$7'])
    copyClass('stock', 'vendor/java_home/lib/rt.jar', 'TimeUnit' + suffix);
  writeFileSync(join(dir('overlay'), 'TimeUnit.class'), image);
  for (const helper of ['DoppioTimeScales', 'DoppioTimeUnit', 'DoppioTimeUnit$1'])
    copyClass('overlay', 'vendor/java_home/lib/doppio.jar', helper);
  const exercise = name => execFileSync(join(home, 'bin/java'), ['-Xverify:all', '--patch-module',
    'java.base=' + join(scratch, 'check') + delimiter + join(scratch, name),
    '-m', 'java.base/java.util.concurrent.TimeUnitParity'], options);
  const original = exercise('stock');
  assert.equal(original.length, 49 * (258 + 4096) * 8 + 7 * 2048 * 12);
  assert.ok(exercise('overlay').equals(original), 'exact conversion and timeout remainder parity');
  console.log('213346 scalar conversions and 14336 timeout decompositions matched the SDK');
} finally {
  rmSync(scratch, {recursive:true, force:true});
}
