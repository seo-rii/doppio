import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {compareLibrary} from './java_library_comparison.mjs';

const {applyModernBootstrapOverlays} = createRequire(import.meta.url)('../build/release-cli/src/ClassLoader.js');
for (const name of ['java/util/Locale', 'java/util/Locale$IsoCountryCode', 'sun/util/locale/BaseLocale']) {
  const read = jar => execFileSync('unzip', ['-p', jar, name + '.class']);
  const stock = read(name.endsWith('$IsoCountryCode') ? 'vendor/java_home/lib/doppio.jar' : 'vendor/java_home/lib/rt.jar');
  const overlay = read('build/modern-bootstrap-overlay/modern-bootstrap.jar');
  assert.deepEqual(overlay, applyModernBootstrapOverlays('L' + name + ';', stock));
  const original = readStructureLayout(stock).methods.entries;
  const generated = readStructureLayout(overlay).methods.entries;
  assert.equal(generated.length, original.length + (name === 'java/util/Locale' ? 6 : 0));
  for (const [index, method] of original.entries()) {
    const current = generated[index];
    assert.equal(current.name, method.name);
    assert.equal(current.descriptor, method.descriptor);
    if (name.endsWith('/BaseLocale') && method.name === 'getLanguage') continue;
    assert.deepEqual(overlay.subarray(current.start, current.end), stock.subarray(method.start, method.end),
      name + '.' + method.name + method.descriptor);
  }
}

await compareLibrary({
  name: 'java-locale',
  phase: 'java.util.Locale',
  inventory: {LocaleIdentifiers: 8},
  only25: [],
  javaRelease: true,
  summary: {cells: 6, outcomes: 48}
});
