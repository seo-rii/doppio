import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-nio-operations',
  phase: 'java.nio.operations',
  inventory: {NioOperations: 3, NioFiles: 2, NioMapped: 5, NioPipes: 6},
  only25: ['NioMapped'],
  javaRelease: true,
  summary: {cells: 21, outcomes: 81}
});
