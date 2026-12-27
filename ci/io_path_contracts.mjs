import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'io-path',
  matched: 9,
  cases: [
    {name: 'IoPathContracts', expected: 'IO|bytes|characters|path defaults|files\n'},
    {name: 'IoPath25', since: 25, expected: 'IO25|live reader|lines|getChars|variadic paths\n'}
  ]
});
