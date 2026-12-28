import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-network-values',
  phase: 'java.network.values',
  inventory: {NetworkValues: 12, AddressLiterals: 37},
  only25: ['AddressLiterals'],
  javaRelease: true,
  summary: {cells: 9, outcomes: 183}
});
