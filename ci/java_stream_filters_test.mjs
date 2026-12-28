import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {compareLibrary} from './java_library_comparison.mjs';

const require = createRequire(import.meta.url);
const {ReferenceClassData} = require('../build/release-cli/src/ClassData');
const {applyModernBootstrapOverlays, ClassLoader} = require('../build/release-cli/src/ClassLoader');
const {decodeMethodCode} = require('../build/release-cli/src/BytecodeVerifier');
const {verifyMethodTypes} = require('../build/release-cli/src/BytecodeTypeVerifier');

let checked = 0;
const readers = [
  'java/io/InvalidClassException', 'java/io/InvalidObjectException', 'java/io/ObjectInputStream',
  'java/io/ObjectStreamConstants', 'java/io/ObjectStreamException', 'java/util/ArrayDeque',
  'java/util/ArrayList', 'java/util/HashMap', 'java/util/HashSet', 'java/util/Hashtable',
  'java/util/IdentityHashMap', 'java/util/PriorityQueue', 'java/util/concurrent/CopyOnWriteArrayList'
];
for (const name of readers) {
  const file = name + '.class';
  const read = jar => execFileSync('unzip', ['-p', jar, file]);
  const stock = read('vendor/java_home/lib/rt.jar'), saved = Buffer.from(stock);
  const transformed = applyModernBootstrapOverlays('L' + name + ';', stock);
  assert.deepEqual(stock, saved);
  assert.deepEqual(transformed, read('build/modern-bootstrap-overlay/modern-bootstrap.jar'));
  const cls = new ReferenceClassData(transformed, null, new ClassLoader(null));
  for (const m of cls.getMethods()) {
    if (!m.declaredCode) continue;
    const input = {
      className: cls.getInternalName(), superClassName: cls.getSuperClassReference().name,
      majorVersion: cls.majorVersion, name: m.name, descriptor: m.rawDescriptor,
      declaredAccessFlags: m.declaredAccessFlags, declaredCode: m.declaredCode,
      constantPool: cls.constantPool
    };
    const result = verifyMethodTypes(input, decodeMethodCode(input));
    assert.ok(result.checkedInstructions > 0);
    checked++;
  }
}
console.log(checked + ' serialization methods verified');

await compareLibrary({
  name: 'java-stream-filters',
  phase: 'java.io.ObjectInputStream',
  inventory: {StreamFilters: 9, StreamFactory: 1},
  only25: [],
  javaRelease: true,
  summary: {cells: 12, outcomes: 60}
});
