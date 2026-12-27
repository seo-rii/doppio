import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name:'java-bootstrap-values',
  phase:'C/E',
  inventory:{BootstrapFactories:4, ExactConversions:1, LibraryValues:3},
  only25:['ExactConversions'],
  javaRelease:true,
  summary:{cells:15, outcomes:45}
});
