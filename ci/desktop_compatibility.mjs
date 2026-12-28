import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'desktop-compatibility',
  headless: true,
  matched: 18,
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
    },
    {
      name: 'DesktopGeometry',
      expected: [
        'paths|trim|append|extrema|both-precisions',
        'hints|identity|validation',
        'numeric|enum|sinhala|myanmar',
        ''
      ].join('\n')
    },
    {
      name: 'DesktopFonts',
      expected: [
        'layout|ranges|bounds',
        'opentype|collection|file|stream|cmap|invalid',
        ''
      ].join('\n')
    }
  ]
});
