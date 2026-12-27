import {runProbe25} from './java25_probe.mjs';

const expected = 'memory: layouts scalars endian slice overlap utf8 bounds alignment readonly owner shared expired\n' +
  'linker: int(int) downcall upcall absent\n' +
  'scalar calls: i32 i64 f32 f64 signed-zero mixed narrow void unbound closed\n' +
  'arrays: live heap alignment overlap equality mismatch streams endian copies\n' +
  'paths: reshape scale offset reverse slice bounds allocators\n' +
  'addresses: opaque typed target null heap-denial copy utf8 utf16 utf32\n';
await runProbe25('ForeignProbe', 'foreign-memory', expected, ['--enable-native-access=ALL-UNNAMED']);
