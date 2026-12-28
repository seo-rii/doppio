import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'component-policies',
  headless: true,
  matched: 6,
  cases: [{
    name: 'ComponentPolicies',
    nativeOptions: [
      '--add-opens=java.desktop/java.awt=ALL-UNNAMED',
      '--add-exports=java.desktop/sun.java2d.pipe=ALL-UNNAMED'
    ],
    expected: [
      'focus|peerless|causes|visibility|eligibility',
      'rectangle|00000011100111000000',
      'empty|00000000000000000000',
      'hole|11111100011000111111',
      'solid|11111111111111111111',
      'triangle|11110111001100010000',
      'action|default|dispatch|enabled',
      ''
    ].join('\n')
  }]
});
