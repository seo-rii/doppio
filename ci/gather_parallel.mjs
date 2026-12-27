import {runProbe25} from './java25_probe.mjs';

await runProbe25('GatherParallelProbe', 'gather-parallel',
  'parallel: split ordered combined finished sequential composed limited failure closed\n');
