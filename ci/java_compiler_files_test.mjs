import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-compiler-files',
  phase: 'java.compiler',
  inventory: {CompilerFileInterfaces:4},
  only25: [],
  javaRelease: true,
  summary: {cells:6, outcomes:24}
});
