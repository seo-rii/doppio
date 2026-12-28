import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name:'java-list-format',
  phase:'E',
  inventory:{LocaleLists:6},
  only25:['LocaleLists'],
  javaRelease:true,
  summary:{cells:3, outcomes:18}
});
