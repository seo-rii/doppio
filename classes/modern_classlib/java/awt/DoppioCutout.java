package java.awt;

import java.awt.geom.AffineTransform;
import java.awt.geom.FlatteningPathIterator;
import java.awt.geom.PathIterator;
import java.awt.geom.Rectangle2D;
import java.util.ArrayList;
import java.util.Collections;
import sun.java2d.pipe.Region;
import sun.java2d.pipe.SpanIterator;

/** Software cutout conversion for the retained Component accessor. */
final class DoppioCutout implements SpanIterator {
  private static int pixel(double position) {
    return (int)Math.ceil(position - 0.5);
  }

  static DoppioCutout raster(Shape deviceShape, int scale, int width, int height) {
    AffineTransform sampling = AffineTransform.getScaleInstance(scale, scale);
    DoppioCutout spans = new DoppioCutout(new FlatteningPathIterator(deviceShape.getPathIterator(sampling), 1.0 / 32));
    spans.intersectClipBox(0, 0, width * scale, height * scale);
    return spans;
  }

  static Region getInstance(Shape shape, AffineTransform transform) {
    if (shape instanceof Rectangle2D && transform == null) {
      Rectangle2D rect = (Rectangle2D)shape;
      if (rect.isEmpty()) return Region.EMPTY_REGION;
      return Region.getInstanceXYXY(pixel(rect.getMinX()), pixel(rect.getMinY()),
          pixel(rect.getMaxX()), pixel(rect.getMaxY()));
    }
    PathIterator path = new FlatteningPathIterator(shape.getPathIterator(transform), 1.0 / 32);
    DoppioCutout spans = new DoppioCutout(path);
    if (spans.edges.isEmpty()) return Region.EMPTY_REGION;
    Region region = Region.getInstanceXYXY(spans.left, spans.top, spans.right, spans.bottom);
    region.appendSpans(spans);
    return region;
  }

  private static final class Edge implements Comparable<Edge> {
    final double x, y, slope;
    final int low, high, direction;
    int crossing;

    Edge(double x0, double y0, double x1, double y1) {
      x = x0;
      y = y0;
      slope = (x1 - x0) / (y1 - y0);
      low = pixel(Math.min(y0, y1));
      high = pixel(Math.max(y0, y1));
      direction = y0 < y1 ? 1 : -1;
    }

    public int compareTo(Edge other) { return Integer.compare(crossing, other.crossing); }
  }

  private final ArrayList<Edge> edges = new ArrayList<>();
  private final ArrayList<Edge> row = new ArrayList<>();
  private final boolean alternate;
  private int left = Integer.MAX_VALUE, right = Integer.MIN_VALUE;
  private int top = Integer.MAX_VALUE, bottom = Integer.MIN_VALUE;
  private int y, next;

  private void edge(double x0, double y0, double x1, double y1) {
    if (pixel(y0) == pixel(y1)) return;
    Edge e = new Edge(x0, y0, x1, y1);
    edges.add(e);
    top = Math.min(top, e.low);
    bottom = Math.max(bottom, e.high);
    left = Math.min(left, pixel(Math.min(x0, x1)));
    right = Math.max(right, pixel(Math.max(x0, x1)));
  }

  private DoppioCutout(PathIterator path) {
    alternate = path.getWindingRule() == PathIterator.WIND_EVEN_ODD;
    double[] xy = new double[6];
    double startX = 0, startY = 0, x = 0, y = 0;
    while (!path.isDone()) {
      int segment = path.currentSegment(xy);
      if (segment == PathIterator.SEG_MOVETO) {
        edge(x, y, startX, startY);
        x = startX = xy[0];
        y = startY = xy[1];
      } else {
        if (segment == PathIterator.SEG_CLOSE) {
          xy[0] = startX;
          xy[1] = startY;
        }
        edge(x, y, xy[0], xy[1]);
        x = xy[0];
        y = xy[1];
      }
      path.next();
    }
    edge(x, y, startX, startY);
    this.y = top;
  }

  public boolean nextSpan(int[] span) {
    while (y < bottom) {
      if (row.isEmpty()) {
        int nextY = bottom;
        for (Edge edge : edges) {
          if (y < edge.low) nextY = Math.min(nextY, edge.low);
          else if (y < edge.high) {
            edge.crossing = pixel(edge.x + (y + 0.5 - edge.y) * edge.slope);
            row.add(edge);
          }
        }
        if (row.isEmpty()) { y = nextY; continue; }
        Collections.sort(row);
        next = 0;
      }
      while (next < row.size()) {
        int from = row.get(next).crossing;
        int winding = 0, to;
        do {
          Edge edge = row.get(next++);
          winding += edge.direction;
          to = edge.crossing;
        } while (next < row.size() && (alternate ? (winding & 1) != 0 : winding != 0));
        from = Math.max(from, left);
        to = Math.min(to, right);
        if (to > from) {
          span[0] = from;
          span[1] = y;
          span[2] = to;
          span[3] = y + 1;
          return true;
        }
      }
      row.clear();
      y++;
    }
    return false;
  }

  public void skipDownTo(int target) {
    if (target > y) { y = target; row.clear(); }
  }
  public void getPathBox(int[] box) {
    box[0] = left; box[1] = top; box[2] = right; box[3] = bottom;
  }
  public void intersectClipBox(int x0, int y0, int x1, int y1) {
    left = Math.max(left, x0);
    right = Math.min(right, x1);
    top = Math.max(top, y0);
    bottom = Math.min(bottom, y1);
    skipDownTo(top);
  }
  public long getNativeIterator() { return 0; }
}
