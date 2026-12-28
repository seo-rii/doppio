import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-mirror-entries',
  phase: 'C/D',
  inventory: {MirrorEntries: 5, PrimitiveNames: 1},
  javaRelease: true,
  only25: ['PrimitiveNames'],
  summary: {cells: 9, outcomes: 33}
});
