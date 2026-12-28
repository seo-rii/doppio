import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {compareLibrary} from './java_library_comparison.mjs';

const {applyModernBootstrapOverlays} = createRequire(import.meta.url)('../build/release-cli/src/ClassLoader.js');
const generator = 'java/util/random/RandomGenerator', split = generator + '$SplittableGenerator';
const splittable = 'Ljava/util/SplittableRandom;', source = 'L' + split + ';';
const stream = 'Ljava/util/stream/Stream;';
const targets = [
  ['Random', [generator, 'java/io/Serializable'], ['from(L' + generator + ';)Ljava/util/Random;']],
  ['SplittableRandom', [generator, split], [
    'nextBytes([B)V', 'split(' + source + ')' + splittable, 'split()' + source, 'split(' + source + ')' + source,
    ...['', 'J', source, 'J' + source].map(args => 'splits(' + args + ')' + stream)
  ]],
  ['concurrent/ThreadLocalRandom', [], ['nextFloat(F)F', 'nextFloat(FF)F']]
];
for (const [type, interfaces, added] of targets) {
  const name = 'java/util/' + type;
  const read = jar => execFileSync('unzip', ['-p', jar, name + '.class']);
  const stock = read('vendor/java_home/lib/rt.jar');
  const overlay = read('build/modern-bootstrap-overlay/modern-bootstrap.jar');
  assert.deepEqual(overlay, applyModernBootstrapOverlays('L' + name + ';', stock));
  const before = readStructureLayout(stock), after = readStructureLayout(overlay);
  const actual = Array.from({length: after.interfaceCount}, (_, i) => {
    const ref = overlay.readUInt16BE(after.interfacesOffset + 2 * i);
    return after.pool[after.pool[ref].first].value;
  });
  assert.deepEqual(actual, interfaces);
  assert.deepEqual(overlay.subarray(after.fields.countOffset, after.fields.end),
    stock.subarray(before.fields.countOffset, before.fields.end));
  assert.equal(after.methods.entries.length, before.methods.entries.length + added.length);
  for (const [index, old] of before.methods.entries.entries()) {
    const member = after.methods.entries[index];
    assert.equal(member.name, old.name);
    assert.equal(member.descriptor, old.descriptor);
    assert.equal(member.flags, old.flags);
    if (old.name === 'internalNextDouble') {
      const length = type === 'Random' ? 4 : 12;
      assert.deepEqual(overlay.subarray(member.code.instructionsOffset, member.code.instructionsOffset + length),
        stock.subarray(old.code.instructionsOffset, old.code.instructionsOffset + length));
    } else if (old.name === 'doubles' && old.descriptor.includes('DD)')) {
      // The checks change, the actual stream construction must stay intact.
      const skip = old.descriptor.startsWith('(J') ? 33 : 16;
      const end = member.code.instructionsOffset + member.code.codeLength;
      assert.deepEqual(overlay.subarray(end - old.code.codeLength + skip, end),
        stock.subarray(old.code.instructionsOffset + skip, old.code.instructionsOffset + old.code.codeLength));
    } else if (old.name === 'nextDouble' && old.descriptor.startsWith('(D')) {
      assert.ok(member.code);
    } else {
      assert.deepEqual(overlay.subarray(member.start, member.end), stock.subarray(old.start, old.end));
    }
  }
  const methods = after.methods.entries.slice(-added.length);
  assert.deepEqual(methods.map(m => m.name + m.descriptor).sort(), added.sort());
  for (const member of methods) {
    assert.ok(member.code);
    const bridge = member.name === 'split' && member.descriptor.endsWith(')' + source);
    assert.equal(member.flags, bridge ? 0x1041 : member.name === 'from' ? 9 : 1);
    if (member.name === 'splits') {
      const signature = member.attributes.entries.find(attr => attr.name === 'Signature');
      assert.equal(after.pool[overlay.readUInt16BE(signature.body)].value,
        member.descriptor.replace(stream, 'Ljava/util/stream/Stream<' + source + '>;'));
    }
  }
}

await compareLibrary({
  name: 'java-random-adoption',
  phase: 'java.util.random',
  inventory: {RandomAdoption: 21, EquiValues: 5},
  only25: ['EquiValues'],
  javaRelease: true,
  summary: {cells: 9, outcomes: 141}
});
