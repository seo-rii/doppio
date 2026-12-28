import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-collection-filters',
  phase: 'java.io.ObjectInputStream',
  inventory: {CollectionFilters: 29},
  only25: [],
  javaRelease: true,
  summary: {cells: 6, outcomes: 174}
});
