import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {compareLibrary} from './java_library_comparison.mjs';

const {applyModernBootstrapOverlays} = createRequire(import.meta.url)('../build/release-cli/src/ClassLoader.js');
for (const [type, added] of Object.entries({
  Clock:1, Instant:1, LocalDate:5, LocalTime:2, OffsetTime:1, 'chrono/Chronology':3,
  'chrono/IsoChronology':2, 'chrono/JapaneseChronology':1, 'chrono/MinguoChronology':1,
  'chrono/ThaiBuddhistChronology':1
})) {
  const name = 'java/time/' + type;
  const read = jar => execFileSync('unzip', ['-p', jar, name + '.class']);
  const stock = read('vendor/java_home/lib/rt.jar');
  const overlay = read('build/modern-bootstrap-overlay/modern-bootstrap.jar');
  assert.deepEqual(overlay, applyModernBootstrapOverlays('L' + name + ';', stock));
  const before = readStructureLayout(stock), after = readStructureLayout(overlay);
  assert.equal(after.methods.entries.length, before.methods.entries.length + added, name);
  for (const [index, old] of before.methods.entries.entries()) {
    const member = after.methods.entries[index];
    assert.equal(member.name, old.name);
    assert.equal(member.descriptor, old.descriptor);
    if (type === 'LocalDate' && member.name === '<clinit>') {
      const epoch = after.fields.entries.find(f => f.name === 'EPOCH');
      assert.equal(epoch.flags, 0x19);
      assert.equal(epoch.descriptor, 'Ljava/time/LocalDate;');
      const prefix = old.code.codeLength - 1;
      assert.deepEqual(overlay.subarray(member.code.instructionsOffset, member.code.instructionsOffset + prefix),
        stock.subarray(old.code.instructionsOffset, old.code.instructionsOffset + prefix));
      continue;
    }
    const bridge = type === 'LocalDate' && member.name === 'getEra';
    if (bridge) assert.equal(member.flags, 0x1041);
    const skip = bridge ? 2 : 0;
    assert.deepEqual(overlay.subarray(member.start + skip, member.end), stock.subarray(old.start + skip, old.end));
  }
  for (const method of after.methods.entries.slice(-added)) {
    assert.ok(method.code);
    assert.equal(method.flags, ['ofInstant', 'tickMillis'].includes(method.name) ? 9 : 1);
    if (method.name === 'datesUntil') assert.ok(method.attributes.entries.some(a => a.name === 'Signature'));
  }
}

// The SDK still constructs every JapaneseEra and owns the lookup table.
for (const name of ['java/time/chrono/JapaneseEra', 'sun/util/calendar/LocalGregorianCalendar']) {
  const read = jar => execFileSync('unzip', ['-p', jar, name + '.class']);
  const stock = read('vendor/java_home/lib/rt.jar');
  const overlay = read('build/modern-bootstrap-overlay/modern-bootstrap.jar');
  assert.deepEqual(overlay, applyModernBootstrapOverlays('L' + name + ';', stock));
  const before = readStructureLayout(stock), after = readStructureLayout(overlay);
  const era = name.endsWith('JapaneseEra');
  assert.equal(before.methods.entries.length, after.methods.entries.length);
  if (era) {
    const field = after.fields.entries.find(f => f.name === 'REIWA');
    assert.equal(field.flags, 0x19);
    assert.equal(field.descriptor, 'Ljava/time/chrono/JapaneseEra;');
  }
  for (const [i, old] of before.methods.entries.entries()) {
    const entry = after.methods.entries[i];
    if (entry.name !== (era ? '<clinit>' : 'getLocalGregorianCalendar')) {
      assert.deepEqual(overlay.subarray(entry.start, entry.end), stock.subarray(old.start, old.end));
    } else {
      assert.equal(entry.code.codeLength, old.code.codeLength + (era ? 7 : 0));
      const prefix = era ? old.code.codeLength - 1 : 42;
      assert.deepEqual(overlay.subarray(entry.code.instructionsOffset, entry.code.instructionsOffset + prefix),
        stock.subarray(old.code.instructionsOffset, old.code.instructionsOffset + prefix));
      if (!era) assert.deepEqual(overlay.subarray(entry.code.instructionsOffset + 45, entry.end),
        stock.subarray(old.code.instructionsOffset + 45, old.end));
    }
  }
}

await compareLibrary({
  name: 'java-time-values',
  phase: 'java.time',
  inventory: {DateOperations: 9, InstantInterval: 1},
  only25: ['InstantInterval'],
  javaRelease: true,
  summary: {cells: 9, outcomes: 57}
});
