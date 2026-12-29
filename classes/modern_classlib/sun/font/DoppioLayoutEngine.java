package sun.font;

import java.awt.GraphicsEnvironment;
import java.awt.geom.Point2D;
import java.text.Normalizer;
import java.util.ArrayList;

/** Layout engine for the script and font runs selected by the SDK's GlyphLayout. */
final class DoppioLayoutEngine implements GlyphLayout.LayoutEngine {
  private final Font2D face;
  private static final GlyphLayout.LayoutEngineFactory FACTORY = new GlyphLayout.LayoutEngineFactory() {
    public GlyphLayout.LayoutEngine getEngine(Font2D font, int script, int language) {
      return new DoppioLayoutEngine(font);
    }
    public GlyphLayout.LayoutEngine getEngine(GlyphLayout.LayoutEngineKey key) {
      return getEngine(key.font(), key.script(), key.lang());
    }
  };

  static GlyphLayout.LayoutEngineFactory instance() {
    return GraphicsEnvironment.isHeadless() ? FACTORY : SunLayoutEngine.instance();
  }

  private DoppioLayoutEngine(Font2D font) { face = font; }

  static final class Glyph {
    final int index;
    final int codePoint;
    int id;
    Glyph(int index, int codePoint, int id) {
      this.index = index;
      this.codePoint = codePoint;
      this.id = id;
    }
  }

  private static boolean mark(int cp) {
    int type = Character.getType(cp);
    return type == Character.NON_SPACING_MARK || type == Character.ENCLOSING_MARK ||
        type == Character.COMBINING_SPACING_MARK;
  }

  // Conjoining Hangul jamo are letters, not combining marks. Include
  // an L + V sequence and an optional final consonant in the NFC cluster.
  // A syllable that already contains L + V can also take a trailing T.
  private static int hangulEnd(int cp, char[] text, int i, int limit) {
    if (i == limit) return i;
    if (cp >= 0x1100 && cp <= 0x1112 && text[i] >= 0x1161 && text[i] <= 0x1175) {
      i++;
    } else if (cp < 0xac00 || cp > 0xd7a3 || (cp - 0xac00) % 28 != 0) {
      return i;
    }
    return i < limit && text[i] >= 0x11a8 && text[i] <= 0x11c2 ? i + 1 : i;
  }

  private static int scriptTag(Character.UnicodeScript script) {
    if (script == Character.UnicodeScript.LATIN) return 0x6c61746e;
    if (script == Character.UnicodeScript.GREEK) return 0x6772656b;
    if (script == Character.UnicodeScript.CYRILLIC) return 0x6379726c;
    return 0x44464c54;
  }

  private static int mirrored(int cp) {
    switch (cp) {
      case '(': return ')';
      case ')': return '(';
      case '[': return ']';
      case ']': return '[';
      case '{': return '}';
      case '}': return '{';
      case '<': return '>';
      case '>': return '<';
      default: return cp;
    }
  }

  public void layout(FontStrikeDesc desc, float[] matrix, int mask, int offset, TextRecord text,
                     int flags, Point2D.Float pen, GlyphLayout.GVData out) {
    FontStrike strike = face.getStrike(desc);
    ArrayList<Glyph> run = new ArrayList<>();
    boolean rightToLeft = flags < 0;
    boolean arabic = false, hasMarks = false;
    int script = 0x44464c54; // DFLT
    for (int i = text.start; i < text.limit;) {
      int start = i;
      int cp = Character.codePointAt(text.text, start, text.limit);
      i += Character.charCount(cp);
      int end = hangulEnd(cp, text.text, i, text.limit);
      if (end != i) {
        String syllable = Normalizer.normalize(new String(text.text, start, end - start), Normalizer.Form.NFC);
        if (syllable.length() == 1 && face.canDisplay(syllable.charAt(0))) {
          cp = syllable.charAt(0);
          i = end;
        }
        end = i;
      }
      while (end < text.limit) {
        int next = Character.codePointAt(text.text, end, text.limit);
        if (!mark(next)) break;
        end += Character.charCount(next);
      }
      if (end != i) {
        String normalized = Normalizer.normalize(new String(text.text, start, end - start), Normalizer.Form.NFC);
        if (normalized.codePointCount(0, normalized.length()) == 1 && face.canDisplay(normalized.codePointAt(0))) {
          cp = normalized.codePointAt(0);
          i = end;
        }
      }
      if (rightToLeft && Character.isMirrored(cp)) cp = mirrored(cp);
      Character.UnicodeScript current = Character.UnicodeScript.of(cp);
      if (current == Character.UnicodeScript.ARABIC) arabic = true;
      if (script == 0x44464c54) script = scriptTag(current);
      if (!rightToLeft && mark(cp)) hasMarks = true;
      run.add(new Glyph(offset + start - text.start, cp, face.charToGlyph(cp)));
    }

    DoppioOpenType tables = null;
    int anchors = 0;
    if (strike instanceof DoppioStrike && (arabic || hasMarks || (flags & 3) != 0)) {
      tables = ((DoppioStrike)strike).layoutTables();
      if (hasMarks) anchors = tables.prepareMarks(run, script);
      if (arabic) tables.joinArabic(run);
      if ((flags & 2) != 0) tables.ligatures(run, DoppioOpenType.LIGA);
    }
    int previous = -1, base = -1;
    for (int i = 0; i < run.size(); i++) {
      Glyph glyph = run.get(rightToLeft ? run.size() - 1 - i : i);
      if (tables != null && previous != -1 && (flags & 1) != 0) {
        int adjustment = tables.kerning(previous, glyph.id);
        if (adjustment != 0) {
          Point2D.Float delta = ((DoppioStrike)strike).translateUnits(adjustment);
          pen.x += delta.x;
          pen.y += delta.y;
        }
      }
      if (out._count == out._glyphs.length) out.grow();
      int n = out._count++;
      out._glyphs[n] = glyph.id | mask;
      out._indices[n] = glyph.index;
      out._positions[n * 2] = pen.x;
      out._positions[n * 2 + 1] = pen.y;
      if (anchors != 0) {
        if (!mark(glyph.codePoint)) {
          base = n;
        } else if (base >= 0) {
          java.awt.Point units = tables.markOffset(anchors, out._glyphs[base] & ~mask, glyph.id);
          if (units != null) {
            Point2D.Float delta = ((DoppioStrike)strike).translateUnits(units.x, units.y);
            out._positions[n * 2] = out._positions[base * 2] + delta.x;
            out._positions[n * 2 + 1] = out._positions[base * 2 + 1] + delta.y;
          }
        }
      }
      Point2D.Float advance = strike.getGlyphMetrics(glyph.id);
      pen.x += advance.x;
      pen.y += advance.y;
      previous = glyph.id;
    }
    out._positions[2 * out._count] = pen.x;
    out._positions[2 * out._count + 1] = pen.y;
  }
}
