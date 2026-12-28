package java.awt.geom;

import java.awt.Shape;
import java.util.Arrays;

/** Coordinate storage and curve bounds shared by the retained geometry classes. */
final class DoppioGeometry {
  private DoppioGeometry() {}

  static void trimToSize(Path2D.Float path) {
    if (path.numTypes < path.pointTypes.length)
      path.pointTypes = Arrays.copyOf(path.pointTypes, path.numTypes);
    if (path.numCoords < path.floatCoords.length)
      path.floatCoords = Arrays.copyOf(path.floatCoords, path.numCoords);
  }

  static void trimToSize(Path2D.Double path) {
    if (path.numTypes < path.pointTypes.length)
      path.pointTypes = Arrays.copyOf(path.pointTypes, path.numTypes);
    if (path.numCoords < path.doubleCoords.length)
      path.doubleCoords = Arrays.copyOf(path.doubleCoords, path.numCoords);
  }

  private static final class Bounds {
    double low = Double.POSITIVE_INFINITY, high = Double.NEGATIVE_INFINITY;
    double last, origin;
    void include(double point) {
      if (point < low) low = point;
      if (point > high) high = point;
    }

    // A Bezier polynomial can only exceed the endpoint bounds at interior
    // derivative roots. Allow one ulp of the coefficient norm for roundoff.
    void curve(double first, double second, double end, boolean cubic, double[] roots) {
      include(end);
      if (first >= low && first <= high && second >= low && second <= high) return;
      double linear = (first - last) * (cubic ? 3 : 2);
      double middle = 3 * (second - first);
      double quadratic = cubic ? middle - linear : (end - first) - (first - last);
      double third = cubic ? (end - last) - middle : 0;
      roots[0] = linear;
      roots[1] = 2 * quadratic;
      roots[2] = 3 * third;
      int count = QuadCurve2D.solveQuadratic(roots);
      double epsilon = Math.ulp(Math.abs(last) + Math.abs(linear) + Math.abs(quadratic) + Math.abs(third));
      for (int i = 0; i < count; i++) {
        double t = roots[i];
        if (t > 0 && t < 1) {
          double p = last + t * (linear + t * (quadratic + t * third));
          include(p - epsilon);
          include(p + epsilon);
        }
      }
    }
  }

  static Rectangle2D getBounds2D(Shape shape) {
    PathIterator it = shape.getPathIterator(null);
    if (it.isDone()) return new Rectangle2D.Double();
    Bounds[] axes = {new Bounds(), new Bounds()};
    double[] points = new double[6], roots = new double[3];
    while (!it.isDone()) {
      int type = it.currentSegment(points);
      for (int axis = 0; axis < 2; axis++) {
        Bounds b = axes[axis];
        switch (type) {
          case PathIterator.SEG_MOVETO:
            b.origin = points[axis];
            // fall through
          case PathIterator.SEG_LINETO:
            b.last = points[axis];
            b.include(b.last);
            break;
          case PathIterator.SEG_QUADTO:
            b.curve(points[axis], points[axis], points[axis + 2], false, roots);
            b.last = points[axis + 2];
            break;
          case PathIterator.SEG_CUBICTO:
            b.curve(points[axis], points[axis + 2], points[axis + 4], true, roots);
            b.last = points[axis + 4];
            break;
          case PathIterator.SEG_CLOSE:
            b.last = b.origin;
            break;
          default: throw new IllegalPathStateException();
        }
      }
      it.next();
    }
    Bounds x = axes[0], y = axes[1];
    return new Rectangle2D.Double(x.low, y.low, x.high - x.low, y.high - y.low);
  }
}
