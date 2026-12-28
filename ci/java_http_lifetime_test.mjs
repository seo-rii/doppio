import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-http-lifetime',
  phase: 'java.http.lifetime',
  inventory: {HttpLifetime: 3, HttpLimits: 4},
  only25: ['HttpLimits'],
  javaRelease: true,
  summary: {cells: 9, outcomes: 30}
});
