import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-input-filters',
  phase: 'java.io.ObjectInputFilter',
  inventory: {InputFilters: 7},
  only25: [],
  javaRelease: true,
  summary: {cells: 6, outcomes: 42}
});

const marker = JSON.parse(readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const {home} = marker.toolchains.find(t => t.feature === 25);
const generated = execFileSync(join(home, 'bin', 'java'), ['ci/InputFilterPackages.java'], {timeout: 120000});
assert.deepEqual(readFileSync('classes/modern_classlib/java/io/DoppioFilterModules.java'), generated);
