import {runProbe25} from './java25_probe.mjs';

await runProbe25('ForeignViews','foreign-views',
  'buffer views share storage\nnative slices and typed dereference\n' +
  'linker options and missing symbols\ncleanup and lifetime\n',
  ['--enable-native-access=ALL-UNNAMED']);
