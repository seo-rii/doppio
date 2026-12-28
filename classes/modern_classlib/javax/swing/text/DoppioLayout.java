package javax.swing.text;

import java.awt.FontMetrics;
import java.awt.Graphics2D;
import java.awt.geom.Rectangle2D;
import java.text.BreakIterator;

/** Fractional Swing text operations shared by the public Utilities methods and the views. */
final class DoppioLayout {
  private DoppioLayout() {}

  static float advance(FontMetrics metrics, char[] chars, int start, int end) {
    if (start == end) return 0;
    return (float)metrics.getFont().getStringBounds(chars, start, end, metrics.getFontRenderContext()).getWidth();
  }

  private static float space(FontMetrics metrics) {
    return advance(metrics, new char[] {' '}, 0, 1);
  }

  private static float walk(Segment text, FontMetrics metrics, float x, float y,
                            Graphics2D g, TabExpander tabs, int base) {
    int end = text.offset + text.count;
    int start = text.offset;
    char[] chars = text.array;
    for (int i = start; i <= end; i++) {
      char ch = i == end ? '\n' : chars[i];
      if (ch != '\t' && ch != '\n' && !(g != null && ch == '\r')) continue;
      // The JDK measures complete runs before a tab in integer pixels, but
      // keeps the final run and the drawing path at subpixel precision.
      if (g == null && ch == '\t') {
        x += metrics.charsWidth(chars, start, i - start);
      } else if (i > start) {
        float next = x + advance(metrics, chars, start, i);
        if (g != null) g.drawString(new String(chars, start, i - start), x, y);
        x = next;
      }
      if (ch == '\t') x = tabs == null ? x + space(metrics) : tabs.nextTabStop(x, base + i - text.offset);
      start = i + 1;
    }
    return x;
  }

  static float drawTabbedText(Segment text, float x, float y, Graphics2D g, TabExpander tabs, int base) {
    return walk(text, g.getFontMetrics(), x, y, g, tabs, base);
  }

  static float getTabbedTextWidth(Segment text, FontMetrics metrics, float x, TabExpander tabs, int base) {
    return walk(text, metrics, x, 0, null, tabs, base) - x;
  }

  static int getTabbedTextOffset(Segment text, FontMetrics metrics, float origin, float x,
                                 TabExpander tabs, int base, boolean round) {
    if (origin >= x) return 0;
    float cursor = origin;
    int start = text.offset;
    for (int i = 0; i < text.count; i++) {
      int index = start + i;
      if (text.array[index] == '\t') {
        cursor = tabs == null ? cursor + space(metrics) : tabs.nextTabStop(cursor, base + i);
      } else {
        cursor += advance(metrics, text.array, index, index + 1);
      }
      if (x < cursor) {
        // Refine the candidate against the whole prefix, allowing for shaping,
        // kerning and rounding. The midpoint belongs to the following offset.
        float target = x - origin;
        int pos = round ? i + 1 : i;
        float width = advance(metrics, text.array, start, start + pos);
        while (pos > 0 && target < width) {
          float previous = advance(metrics, text.array, start, start + pos - 1);
          if (round && target - previous >= width - target) break;
          pos--;
          width = previous;
        }
        return pos;
      }
    }
    return text.count;
  }

  static int getBreakLocation(Segment text, FontMetrics metrics, float x, float limit, TabExpander tabs, int base) {
    int pos = getTabbedTextOffset(text, metrics, x, limit, tabs, base, false);
    if (pos >= text.count - 1) return text.count;
    for (int i = text.offset + pos; i >= text.offset; i--) {
      char ch = text.array[i];
      if (ch >= 256) {
        BreakIterator lines = BreakIterator.getLineInstance();
        lines.setText(text);
        int boundary = lines.preceding(i + 1);
        return boundary > text.offset ? boundary - text.offset : pos;
      }
      if (Character.isWhitespace(ch)) return i - text.offset + 1;
    }
    return pos;
  }

  @SuppressWarnings("deprecation")
  static int getRowEnd(JTextComponent text, int position) throws BadLocationException {
    // The initial caret is fractional. The JDK scans subsequent model
    // positions using integer rectangles and skips zero-height cells.
    Rectangle2D cell = text.modelToView2D(position);
    if (cell == null) return -1;
    double y = cell.getY();
    int limit = text.getDocument().getLength();
    for (int i = position; cell != null && cell.getY() == y;) {
      if (cell.getHeight() != 0) position = i;
      if (++i > limit) break;
      cell = text.modelToView(i);
    }
    return position;
  }

  static int getPositionAbove(JTextComponent text, int position, float x) throws BadLocationException {
    int from = Utilities.getRowStart(text, position) - 1;
    return from < 0 ? -1 : nearest(text, position, x, from, -1, 0);
  }

  static int getPositionBelow(JTextComponent text, int position, float x) throws BadLocationException {
    int from = Utilities.getRowEnd(text, position) + 1;
    return from <= 0 ? -1 : nearest(text, position, x, from, 1, text.getDocument().getLength());
  }

  private static int nearest(JTextComponent text, int position, float x, int from, int step, int limit)
      throws BadLocationException {
    double distance = Integer.MAX_VALUE, y = 0;
    for (int i = from; step > 0 ? i <= limit : i >= limit; i += step) {
      Rectangle2D cell = text.modelToView2D(i);
      if (i == from) y = cell.getY();
      if (cell == null || cell.getY() != y) break;
      double candidate = Math.abs(x - cell.getX());
      if (candidate < distance) {
        position = i;
        distance = candidate;
      }
    }
    return position;
  }
}
