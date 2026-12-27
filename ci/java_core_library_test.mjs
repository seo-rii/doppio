import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-core-library',
  phase: 'E3',
  inventory: {CoreText:5, Java21StringIndexOfRange:8, FusedArithmetic:3, ExactPowers:3, UnicodeSubsets:4},
  only25: ['ExactPowers'],
  summary: {cells:27, outcomes:129}
});
