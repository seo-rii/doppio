import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-thread-inheritance',
  phase: 'java.thread.inheritance',
  inventory: {ThreadInheritance: 5},
  only25: [],
  javaRelease: true,
  summary: {cells: 6, outcomes: 30}
});
