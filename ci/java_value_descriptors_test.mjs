import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-value-descriptors',
  phase: 'C6',
  inventory: {ValueDescriptors: 6},
  only25: [],
  summary: {cells: 6, outcomes: 36}
});
