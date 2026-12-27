import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'headless-desktop',
  headless: true,
  matched: 21,
  cases: [
    {name: 'HeadlessDesktop', expected: 'HEADLESS|desktop|taskbar|events|callbacks|signatures|focus\n'},
    {name: 'ResolutionImages', expected: 'IMAGES|pixels|variants|identity|order|validation\n'},
    {name: 'DesktopValues', expected: 'DESKTOP|annotations|icon|selection|accessibility|print\n'},
    {name: 'OutputBins', since: 25, expected: 'PRINT|sealed|bins|labels|serialization\n'}
  ]
});
