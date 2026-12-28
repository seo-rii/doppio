import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name:'java-numeric-wrappers',
  phase:'E3',
  inventory:{NumericWrappers:5},
  only25:[],
  summary:{cells:6, outcomes:30}
});
