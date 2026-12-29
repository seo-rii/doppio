import {runFileMatrix} from './file_runtime_matrix.mjs';

await runFileMatrix({
  prefix: 'desktop-compatibility',
  headless: true,
  bundledFonts: true,
  matched: 36,
  cases: [
    {name:'DesktopFontPath', expected:'fontpath|truetype|collection|family|glyphs|conflict\n'},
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
        'raster|metrics|triangle|clip|antialias|copy|blend|swing',
        'editing|advance|caret|insets|viewport',
        'opentype|collection|file|stream|cmap|invalid',
        'strike|advance|hdmx|line|glyph|bounds|transform|register',
        'logical|families|metrics|monospaced|outlines',
        'layout|nfc|rtl|arabic|kerning|ligatures',
        ''
      ].join('\n')
    },
    {
      name: 'DesktopWindows',
      expected: [
        'peers|robot|drag|drop',
        'popup|dispatch|heavy|validation',
        'chooser|install|toggle|selection|layout',
        'spinner|install|change|editor|override',
        'controls|laf|palette|dialog',
        'files|links|icons|folders',
        ''
      ].join('\n')
    },
    {
      name: 'DesktopPainting',
      expected: [
        'graphics|width|clip|draw|underline|synth',
        'tabs|advance|draw|round|break',
        'navigation|above|below|edges',
        'views|plain|wrapped|echo',
        ''
      ].join('\n')
    }
  ]
});
