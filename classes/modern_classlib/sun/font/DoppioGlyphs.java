package sun.font;

import java.awt.geom.AffineTransform;
import java.awt.geom.GeneralPath;
import java.awt.geom.Point2D;
import java.nio.BufferUnderflowException;
import java.nio.ByteBuffer;
import java.util.ArrayList;

/** Bounded TrueType glyf/loca reader. Coordinates stay in design units. */
final class DoppioGlyphs {
  private final ByteBuffer locations;
  private final ByteBuffer data;
  private final boolean wide;
  private final int count;

  DoppioGlyphs(TrueTypeFont face) {
    count = face.getNumGlyphs();
    locations = face.getTableBuffer(0x6c6f6361); // loca
    data = face.getTableBuffer(0x676c7966); // glyf
    if (locations == null || data == null)
      throw new UnsupportedOperationException("Outlines require TrueType glyf and loca tables");
    wide = face.getTableBuffer(0x68656164).getShort(50) != 0;
  }

  private int offset(int glyph) {
    return wide ? locations.getInt(glyph * 4) : (locations.getShort(glyph * 2) & 0xffff) * 2;
  }

  private static final class Outline {
    final GeneralPath path = new GeneralPath();
    final ArrayList<Point2D.Float> points = new ArrayList<>();
  }

  private static final class Budget {
    int points = 65536;
    int components = 1024;
  }

  GeneralPath outline(int glyph) {
    if (glyph == 0xfffe || glyph == 0xffff) return new GeneralPath();
    try {
      return read(glyph, 0, new Budget()).path;
    } catch (BufferUnderflowException | IndexOutOfBoundsException | IllegalArgumentException malformed) {
      throw new InternalError("Invalid TrueType glyph " + glyph, malformed);
    }
  }

  private Outline read(int glyph, int depth, Budget budget) {
    if (glyph < 0 || glyph >= count || depth > 32 || --budget.components < 0)
      throw new IllegalArgumentException("Invalid composite glyph");
    int start = offset(glyph), end = offset(glyph + 1);
    Outline result = new Outline();
    if (start == end) return result;
    if (start < 0 || end < start || end > data.limit()) throw new IllegalArgumentException("Bad glyph offset");
    ByteBuffer block = data.duplicate();
    block.limit(end);
    block.position(start);
    int contours = block.getShort();
    block.position(block.position() + 8); // xMin, yMin, xMax, yMax
    if (contours > 0) simple(block, contours, result, budget);
    if (contours < 0) composite(block, result, depth, budget);
    return result;
  }

  private static void simple(ByteBuffer in, int contours, Outline result, Budget budget) {
    int[] ends = new int[contours];
    for (int i = 0; i < contours; i++) {
      ends[i] = in.getShort() & 0xffff;
      if (i > 0 && ends[i] <= ends[i - 1]) throw new IllegalArgumentException("Unordered endpoints");
    }
    int n = ends[contours - 1] + 1;
    if ((budget.points -= n) < 0) throw new IllegalArgumentException("Too many points");
    int instructions = in.getShort() & 0xffff;
    in.position(in.position() + instructions);
    int[] flags = new int[n];
    for (int i = 0; i < n;) {
      int flag = in.get() & 0xff;
      int repeat = (flag & 8) == 0 ? 1 : 1 + (in.get() & 0xff);
      if (repeat > n - i) throw new IllegalArgumentException("Bad flag count");
      while (repeat-- > 0) flags[i++] = flag;
    }
    for (int axis = 0; axis < 2; axis++) {
      int shortDelta = 2 << axis, positiveOrZero = 16 << axis, value = 0;
      for (int i = 0; i < n; i++) {
        boolean positive = (flags[i] & positiveOrZero) != 0;
        if ((flags[i] & shortDelta) != 0) value += (in.get() & 0xff) * (positive ? 1 : -1);
        else if (!positive) value += in.getShort();
        if (axis == 0) result.points.add(new Point2D.Float(value, 0));
        else result.points.get(i).y = value;
      }
    }
    int start = 0;
    for (int end : ends) {
      contour(result, flags, start, end);
      start = end + 1;
    }
  }

  private static void contour(Outline outline, int[] flags, int first, int last) {
    GeneralPath path = outline.path;
    Point2D.Float start = outline.points.get(first), end = outline.points.get(last);
    if ((flags[first] & 1) != 0) first++;
    else if ((flags[last] & 1) != 0) {
      start = end;
      last--;
    } else start = new Point2D.Float((start.x + end.x) / 2, (start.y + end.y) / 2);
    path.moveTo(start.x, start.y);
    Point2D.Float control = null;
    for (int i = first; i <= last; i++) {
      Point2D.Float point = outline.points.get(i);
      if ((flags[i] & 1) != 0) {
        if (control == null) path.lineTo(point.x, point.y);
        else path.quadTo(control.x, control.y, point.x, point.y);
        control = null;
      } else {
        // Two consecutive control points imply a midpoint on the curve.
        if (control != null) path.quadTo(control.x, control.y, (control.x + point.x) / 2, (control.y + point.y) / 2);
        control = point;
      }
    }
    if (control != null) path.quadTo(control.x, control.y, start.x, start.y);
    path.closePath();
  }

  private static double f2dot14(ByteBuffer in) { return in.getShort() / 16384.0; }

  private void composite(ByteBuffer in, Outline result, int depth, Budget budget) {
    int flags;
    do {
      flags = in.getShort() & 0xffff;
      int index = in.getShort() & 0xffff;
      boolean words = (flags & 1) != 0, xy = (flags & 2) != 0;
      int a = words ? in.getShort() : in.get(), b = words ? in.getShort() : in.get();
      double xx = 1, yy = 1, xyScale = 0, yxScale = 0;
      if ((flags & 8) != 0) xx = yy = f2dot14(in);
      else if ((flags & 64) != 0) {
        xx = f2dot14(in);
        yy = f2dot14(in);
      } else if ((flags & 128) != 0) {
        xx = f2dot14(in);
        yxScale = f2dot14(in);
        xyScale = f2dot14(in);
        yy = f2dot14(in);
      }
      Outline child = read(index, depth + 1, budget);
      double dx = a, dy = b;
      if (!xy) {
        int mask = words ? 0xffff : 0xff;
        Point2D.Float origin = result.points.get(a & mask);
        Point2D.Float anchor = child.points.get(b & mask);
        dx = origin.x - (xx * anchor.x + xyScale * anchor.y);
        dy = origin.y - (yxScale * anchor.x + yy * anchor.y);
      } else if ((flags & 2048) != 0) {
        dx = xx * a + xyScale * b;
        dy = yxScale * a + yy * b;
      }
      AffineTransform transform = new AffineTransform(xx, yxScale, xyScale, yy, dx, dy);
      result.path.append(child.path.getPathIterator(transform), false);
      for (Point2D.Float p : child.points) {
        transform.transform(p, p);
        result.points.add(p);
      }
    } while ((flags & 32) != 0);
  }
}
