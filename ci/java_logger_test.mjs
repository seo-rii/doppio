import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-logger',
  phase: 'G1',
  inventory: {LoggerBridge: 3, LoggerProvider: 3},
  only25: [],
  services: {
    LoggerProvider: {'java.lang.System$LoggerFinder': 'classes.modern_test.LoggerProvider$Finder'}
  },
  summary: {cells: 12, outcomes: 36}
});
