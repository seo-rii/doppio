import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'desktop-compatibility',
  headless: true,
  matched: 6,
  cases: [
    {
      name: 'DesktopModels',
      expected: [
        'models|order|notifications|selection|errors',
        'focus|target|defaults|modifiers|generic',
        'slider|actions|model|changes',
        'list|click|selection',
        ''
      ].join('\n')
    }
  ]
});
