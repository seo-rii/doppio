import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-regex',
  phase: 'E3',
  inventory: {RegexContracts: 7},
  only25: [],
  summary: {cells: 6, outcomes: 42}
});
