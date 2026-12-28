import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-tls-values',
  phase: 'java.tls.values',
  inventory: {TlsValues: 14, TlsProviders: 4, TlsSessionExtensions: 2},
  only25: ['TlsSessionExtensions'],
  javaRelease: true,
  summary: {cells: 15, outcomes: 114}
});
