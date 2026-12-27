import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-language-model',
  phase: 'java.compiler',
  inventory: {LanguageModel:6, ModelUtilities:3},
  only25: ['ModelUtilities'],
  javaRelease: true,
  summary: {cells:9, outcomes:45}
});
