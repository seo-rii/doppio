package sun.font;

import java.nio.ByteBuffer;
import java.util.ArrayList;
import sun.font.DoppioLayoutEngine.Glyph;

/** Selected OpenType GSUB and GPOS operations plus the horizontal format-0 kern table. */
final class DoppioOpenType {
  private static final int INIT = 0x696e6974, MEDI = 0x6d656469, FINA = 0x66696e61, ISOL = 0x69736f6c;
  private static final int RLIG = 0x726c6967;
  static final int LIGA = 0x6c696761;
  private final ByteBuffer substitutions;
  private final ByteBuffer positioning;
  private final ByteBuffer pairs;
  private final int glyphCount;

  DoppioOpenType(TrueTypeFont face) {
    substitutions = face.getTableBuffer(0x47535542); // GSUB
    positioning = face.getTableBuffer(0x47504f53); // GPOS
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

  private static int coverage(ByteBuffer data, int table, int glyph) {
    int format = u16(data, table);
    if (format != 1 && format != 2) return -1;
    int lo = 0, hi = u16(data, table + 2) - 1;
    while (lo <= hi) {
      int mid = (lo + hi) >>> 1;
      int entry = table + 4 + mid * (format == 1 ? 2 : 6);
      int first = u16(data, entry), last = format == 1 ? first : u16(data, entry + 2);
      if (glyph < first) hi = mid - 1;
      else if (glyph > last) lo = mid + 1;
      else return format == 1 ? mid : u16(data, entry + 4) + glyph - first;
    }
    return -1;
  }

  // Script default language-system lookups, indexed by feature tag.
  // The layout engine already groups script runs before calling this code.
  private static int featureLookups(ByteBuffer table, int script, int feature) {
    if (table == null) return 0;
    int scripts = u16(table, 4), features = u16(table, 6);
    int selected = 0;
    for (int i = 0; i < u16(table, scripts); i++) {
      int p = scripts + 2 + 6 * i;
      int tag = table.getInt(p);
      if (tag == script || tag == 0x44464c54) { // DFLT
        selected = scripts + u16(table, p + 4);
        if (tag == script) break;
      }
    }
    if (selected == 0 || u16(table, selected) == 0) return 0;
    int language = selected + u16(table, selected);
    int count = u16(table, language + 4);
    for (int i = 0; i < count; i++) {
      int id = u16(table, language + 6 + i * 2);
      if (id >= u16(table, features)) continue;
      int entry = features + 2 + id * 6;
      if (table.getInt(entry) == feature) return features + u16(table, entry + 4) + 2;
    }
    return 0;
  }

  private static int lookup(ByteBuffer table, int index) {
    int list = u16(table, 8);
    if (index >= u16(table, list)) return 0;
    return list + u16(table, list + 2 + index * 2);
  }

  private int glyphClass(int table, int glyph) {
    int format = read(table);
    if (format == 1) {
      int index = glyph - read(table + 2);
      return index >= 0 && index < read(table + 4) ? read(table + 6 + 2 * index) : 0;
    }
    if (format != 2) return -1;
    int lo = 0, hi = read(table + 2) - 1;
    while (lo <= hi) {
      int mid = (lo + hi) >>> 1, entry = table + 4 + mid * 6;
      if (glyph < read(entry)) hi = mid - 1;
      else if (glyph > read(entry + 2)) lo = mid + 1;
      else return read(entry + 4);
    }
    return 0;
  }

  private int single(int table, int glyph, int at) {
    int format = read(table), target = glyph;
    if (format == 1) target = (glyph + read(table + 4)) & 0xffff;
    else if (format == 2 && at < read(table + 4)) target = read(table + 6 + 2 * at);
    return target < glyphCount ? target : glyph;
  }

  // GSUB chained class contexts (type 6 format 2) for combining marks.
  // A rule lists nearest preceding classes first, then input and lookahead.
  // Process only direct single substitutions, never recursive lookups.
  private int chain(int table, ArrayList<Glyph> run, int i, int budget) {
    if (read(table) != 2 || coverage(substitutions, table + read(table + 2), run.get(i).id) < 0) return budget;
    int back = table + read(table + 4), input = table + read(table + 6), ahead = table + read(table + 8);
    int first = glyphClass(input, run.get(i).id);
    if (first < 0 || first >= read(table + 10)) return budget;
    int setOffset = read(table + 12 + first * 2);
    if (setOffset == 0) return budget;
    int set = table + setOffset;
    rules: for (int r = 0; r < read(set) && --budget > 0; r++) {
      int p = set + read(set + 2 + r * 2);
      int before = read(p);
      p += 2;
      if (before > i) continue;
      for (int j = 1; j <= before; j++, p += 2)
        if (--budget <= 0 || glyphClass(back, run.get(i - j).id) != read(p)) continue rules;
      int count = read(p);
      p += 2;
      if (count == 0 || count > run.size() - i) continue;
      for (int j = 1; j < count; j++, p += 2)
        if (--budget <= 0 || glyphClass(input, run.get(i + j).id) != read(p)) continue rules;
      int after = read(p);
      p += 2;
      if (after > run.size() - i - count) continue;
      for (int j = 0; j < after; j++, p += 2)
        if (--budget <= 0 || glyphClass(ahead, run.get(i + count + j).id) != read(p)) continue rules;
      int records = read(p);
      p += 2;
      for (int j = 0; j < records && --budget > 0; j++, p += 4) {
        int idx = read(p), op = lookup(substitutions, read(p + 2));
        if (idx >= count || op == 0 || read(op) != 1 || read(op + 2) != 0) continue;
        Glyph glyph = run.get(i + idx);
        for (int t = 0; t < read(op + 4) && --budget > 0; t++) {
          int part = op + read(op + 6 + 2 * t);
          int at = coverage(substitutions, part + read(part + 2), glyph.id);
          if (at < 0) continue;
          glyph.id = single(part, glyph.id, at);
          break;
        }
      }
      break;
    }
    return budget;
  }

  int prepareMarks(ArrayList<Glyph> run, int script) {
    try {
      int list = featureLookups(substitutions, script, 0x63636d70); // ccmp
      if (list != 0) {
        int budget = Math.min(65536, substitutions.limit());
        for (int l = 0; l < read(list) && --budget > 0; l++) {
          int op = lookup(substitutions, read(list + 2 + 2 * l));
          if (op == 0 || read(op) != 6 || read(op + 2) != 0) continue;
          for (int i = 0; i < run.size() && --budget > 0; i++) {
            for (int t = 0; t < read(op + 4) && --budget > 0; t++) {
              int part = op + read(op + 6 + 2 * t);
              budget = chain(part, run, i, budget);
            }
          }
        }
      }
      return featureLookups(positioning, script, 0x6d61726b); // mark
    } catch (IndexOutOfBoundsException malformed) {
      return 0;
    }
  }

  // GPOS mark-to-base, type 4. Both anchors are in font units. Their
  // difference is relative to the base origin, independent of its advance.
  java.awt.Point markOffset(int list, int base, int mark) {
    ByteBuffer data = positioning;
    try {
      int budget = Math.min(65536, data.limit());
      for (int i = 0; i < u16(data, list) && --budget > 0; i++) {
        int op = lookup(data, u16(data, list + 2 + 2 * i));
        if (op == 0 || u16(data, op) != 4 || (u16(data, op + 2) & ~4) != 0) continue;
        for (int t = 0; t < u16(data, op + 4) && --budget > 0; t++) {
          int part = op + u16(data, op + 6 + 2 * t);
          if (u16(data, part) != 1) continue;
          int m = coverage(data, part + u16(data, part + 2), mark);
          int b = coverage(data, part + u16(data, part + 4), base);
          if (m < 0 || b < 0) continue;
          int classes = u16(data, part + 6);
          int marks = part + u16(data, part + 8), bases = part + u16(data, part + 10);
          if (m >= u16(data, marks) || b >= u16(data, bases)) continue;
          int kind = u16(data, marks + 2 + 4 * m);
          long index = (long)b * classes + kind;
          if (kind >= classes || index >= (data.limit() - bases - 2) / 2) continue;
          int from = u16(data, marks + 4 + 4 * m), to = u16(data, bases + 2 + (int)index * 2);
          if (from == 0 || to == 0) continue;
          from += marks;
          to += bases;
          if (u16(data, from) < 1 || u16(data, from) > 3 || u16(data, to) < 1 || u16(data, to) > 3) continue;
          return new java.awt.Point(data.getShort(to + 2) - data.getShort(from + 2),
              data.getShort(to + 4) - data.getShort(from + 4));
        }
      }
    } catch (IndexOutOfBoundsException malformed) {
      // Ignore optional positioning records outside the table.
    }
    return null;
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
            int at = coverage(substitutions, table + read(table + 2), glyph);
            if (at < 0) continue;
            int format = read(table);
            if (type == 1) {
              return single(table, glyph, at);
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
