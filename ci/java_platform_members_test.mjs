import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-platform-members',
  phase: 'Core classes, service providers, variable handles and localized formats',
  inventory: {CoreDeclarations:23, ServiceDeclarations:14, ViewHandles:11, CoordinateHandles:9,
    FormatDeclarations:32, LocaleZones:22, StrictFormat:18},
  only25: ['CoordinateHandles','StrictFormat'],
  javaRelease: true,
  summary: {cells:36, outcomes:693}
});
