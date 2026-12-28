import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'swing-coordinates',
  headless: true,
  matched: 6,
  cases: [{
    name: 'SwingCoordinates',
    nativeOptions: ['--add-opens=java.desktop/javax.swing.plaf.basic=ALL-UNNAMED'],
    expected: [
      'legacy|point|tooltip|truncation|identity',
      'dispatch|bias|delegates|primary',
      'basic|fractional|allocation|null|exception',
      'metadata|declared|exceptions',
      ''
    ].join('\n')
  }]
});
