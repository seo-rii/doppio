import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name:'java-provider-dispatch',
  phase:'G',
  inventory:{ProviderDispatch:4, SoundFiles:3},
  only25:['ProviderDispatch','SoundFiles'],
  summary:{cells:6, outcomes:21}
});
