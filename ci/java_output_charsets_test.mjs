import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-output-charsets',
  phase: 'F1',
  inventory: {OutputCharsets: 11, OutputFiles: 4},
  only25: [],
  summary: {cells: 12, outcomes: 90}
});
