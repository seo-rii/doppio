import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-mirror-entries',
  phase: 'C/D',
  inventory: {MirrorEntries: 3, PrimitiveNames: 1},
  only25: ['PrimitiveNames'],
  summary: {cells: 9, outcomes: 21}
});
