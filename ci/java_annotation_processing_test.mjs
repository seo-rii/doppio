import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-annotation-processing',
  phase: 'java.compiler',
  inventory: {ProcessingDefaults:3},
  only25: [],
  javaRelease: true,
  summary: {cells:6, outcomes:18}
});
