import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-layout-access',
  phase: 'F4',
  inventory: {LayoutAccess: 5},
  only25: ['LayoutAccess'],
  summary: {cells: 3, outcomes: 15}
});
