import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-tiff',
  phase: 'desktop',
  inventory: {TiffValues:7},
  only25: [],
  javaRelease: true,
  summary: {cells:6, outcomes:42}
});
