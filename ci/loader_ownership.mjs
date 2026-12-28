import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'loader-ownership',
  matched: 6,
  cases: [{
    name: 'LoaderOwnership',
    expected: [
      'names|app|platform|secure|parallel',
      'urls|parent|path|factory|invalid',
      'ownership|identity|definition|module',
      'lookup|module|virtual|lazy|unchecked',
      'metadata|constructors|generics|reflection|handle',
      ''
    ].join('\n')
  }]
});
