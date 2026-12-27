import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-parameter-data',
  phase: 'parameter-data',
  inventory: {ParameterContracts:7, ParameterMetadata25:3},
  only25: ['ParameterMetadata25'],
  javaRelease: true,
  summary: {cells:9, outcomes:51}
});
