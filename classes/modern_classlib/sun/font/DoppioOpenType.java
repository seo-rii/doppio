package sun.font;

import java.nio.ByteBuffer;
import java.util.ArrayList;
import sun.font.DoppioLayoutEngine.Glyph;

/** A subset of OpenType GSUB plus the horizontal format-0 kern table. */
final class DoppioOpenType {
  private static final int INIT = 0x696e6974, MEDI = 0x6d656469, FINA = 0x66696e61, ISOL = 0x69736f6c;
  private static final int RLIG = 0x726c6967;
  static final int LIGA = 0x6c696761;
  private final ByteBuffer substitutions;
  private final ByteBuffer pairs;
  private final int glyphCount;

  DoppioOpenType(TrueTypeFont face) {
    substitutions = face.getTableBuffer(0x47535542); // GSUB
    pairs = face.getTableBuffer(0x6b65726e); // kern
    glyphCount = face.getNumGlyphs();
  }

  private static int u16(ByteBuffer buffer, int position) { return buffer.getShort(position) & 0xffff; }

  int kerning(int first, int second) {
    if (pairs == null) return 0;
    try {
      if (u16(pairs, 0) != 0) return 0;
      int end = u16(pairs, 2), pos = 4;
      long key = ((long)first << 16) | second;
      for (int i = 0; i < end; i++) {
        int size = u16(pairs, pos + 2);
        if (size < 6 || pos + size > pairs.limit()) return 0;
        if (u16(pairs, pos + 4) == 1) {
          int lo = 0, hi = u16(pairs, pos + 6) - 1;
          while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            int address = pos + 14 + 6 * mid;
            long value = pairs.getInt(address) & 0xffffffffL;
            if (value < key) lo = mid + 1;
            else if (value > key) hi = mid - 1;
            else return pairs.getShort(address + 4);
          }
        }
        pos += size;
      }
    } catch (IndexOutOfBoundsException malformed) {
      // Optional shaping data must not prevent use of a valid cmap/hmtx pair.
    }
    return 0;
  }

  private int read(int pos) { return u16(substitutions, pos); }

  private int coverage(int table, int glyph) {
    int format = read(table);
    if (format != 1 && format != 2) return -1;
    int lo = 0, hi = read(table + 2) - 1;
    while (lo <= hi) {
      int mid = (lo + hi) >>> 1;
      int entry = table + 4 + mid * (format == 1 ? 2 : 6);
      int first = read(entry), last = format == 1 ? first : read(entry + 2);
      if (glyph < first) hi = mid - 1;
      else if (glyph > last) lo = mid + 1;
      else return format == 1 ? mid : read(entry + 4) + glyph - first;
    }
    return -1;
  }

  // Apply the feature's lookup tables in font order. Type 1 substitutes
  // single glyphs. Type 4 contracts matched sequences to one ligature.
  private int substitute(int feature, int glyph, ArrayList<Glyph> run, int index) {
    if (substitutions == null) return glyph;
    try {
      // Untrusted offsets may repeatedly reference the same subtable.
      int budget = Math.min(65536, substitutions.limit());
      int features = read(6), lookups = read(8);
      int total = read(features);
      for (int f = 0; f < total && --budget > 0; f++) {
        int entry = features + 2 + 6 * f;
        if (substitutions.getInt(entry) != feature) continue;
        int pos = features + read(entry + 4);
        int n = read(pos + 2);
        for (int i = 0; i < n && --budget > 0; i++) {
          int id = read(pos + 4 + 2 * i);
          if (id >= read(lookups)) continue;
          int lookup = lookups + read(lookups + 2 + 2 * id);
          int type = read(lookup);
          if (type != (run == null ? 1 : 4)) continue;
          int tables = read(lookup + 4);
          for (int t = 0; t < tables && --budget > 0; t++) {
            int table = lookup + read(lookup + 6 + 2 * t);
            int at = coverage(table + read(table + 2), glyph);
            if (at < 0) continue;
            int format = read(table);
            if (type == 1) {
              int target = glyph;
              if (format == 1) target = (glyph + read(table + 4)) & 0xffff;
              else if (format == 2 && at < read(table + 4)) target = read(table + 6 + 2 * at);
              if (target < glyphCount) return target;
            } else if (format == 1 && at < read(table + 4)) {
              int set = table + read(table + 6 + 2 * at);
              for (int j = 0; j < read(set) && --budget > 0; j++) {
                int lig = set + read(set + 2 + 2 * j);
                int target = read(lig), count = read(lig + 2);
                if (target >= glyphCount || count < 2 || count > run.size() - index) continue;
                int matched = 1;
                while (matched < count && --budget > 0 && read(lig + 2 + matched * 2) == run.get(index + matched).id) matched++;
                if (matched != count) continue;
                run.subList(index + 1, index + count).clear();
                return target;
              }
            }
          }
        }
      }
    } catch (IndexOutOfBoundsException malformed) {
      return glyph;
    }
    return glyph;
  }

  void ligatures(ArrayList<Glyph> run, int feature) {
    for (int i = 0; i < run.size() - 1; i++) {
      Glyph glyph = run.get(i);
      glyph.id = substitute(feature, glyph.id, run, i);
    }
  }

  void joinArabic(ArrayList<Glyph> run) {
    int previous = -1;
    boolean[] joinsLeft = new boolean[run.size()];
    boolean[] joinsRight = new boolean[run.size()];
    for (int i = 0; i < run.size(); i++) {
      Glyph current = run.get(i);
      if (Character.getType(current.codePoint) == Character.NON_SPACING_MARK) continue;
      if (previous >= 0 && substitute(FINA, current.id, null, 0) != current.id) {
        int before = run.get(previous).id;
        if (substitute(INIT, before, null, 0) != before) {
          joinsLeft[previous] = true;
          joinsRight[i] = true;
        }
      }
      previous = i;
    }
    for (int i = 0; i < run.size(); i++) {
      int feature = joinsLeft[i] ? (joinsRight[i] ? MEDI : INIT) : (joinsRight[i] ? FINA : ISOL);
      Glyph glyph = run.get(i);
      glyph.id = substitute(feature, glyph.id, null, 0);
    }
    ligatures(run, RLIG);
  }
}
