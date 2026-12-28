import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-reflected-flags',
  phase: 'java.lang.reflect.AccessFlag',
  inventory: {ReflectedFlags: 4},
  only25: [],
  javaRelease: true,
  summary: {cells: 6, outcomes: 24}
});
