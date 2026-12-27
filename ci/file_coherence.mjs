// Only the Linux Node backend offers descriptor-relative calls.
import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'file-coherence',
  matched: 10,
  skipped: 2,
  cases: [
    {
      name: 'MappedViews',
      expected: 'MAPPED|overlap|channel|private|truncate|readonly|rename|unlink|clean\n',
      nativeOptions: ['--add-opens','java.base/java.nio=ALL-UNNAMED',
        '--add-opens','java.base/jdk.internal.ref=ALL-UNNAMED']
    },
    {
      name: 'DirectoryAnchor',
      expected: 'DIRECTORY|secure|rename|nofollow|nested|move|delete|close\n',
      unsupported: {chromium: 'DIRECTORY|unsupported|ordinary=true\n'}
    }
  ]
});
