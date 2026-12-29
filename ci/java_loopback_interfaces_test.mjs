import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-loopback-interfaces',
  phase: 'java.loopback.interfaces',
  inventory: {LoopbackInterfaces: 3},
  only25: [],
  javaRelease: true,
  summary: {cells: 6, outcomes: 18}
});
