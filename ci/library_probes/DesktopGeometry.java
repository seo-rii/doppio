package classes.modern_test;

import java.awt.RenderingHints;
import java.awt.font.NumericShaper;
import java.awt.font.NumericShaper.Range;
import java.awt.geom.*;
import java.lang.reflect.Modifier;
import java.util.EnumSet;

public class DesktopGeometry {
  static void check(boolean value) {
    if (!value) throw new AssertionError();
  }
  static void close(double actual, double expected) {
    if (Math.abs(actual - expected) > 1e-10) throw new AssertionError(actual);
  }
  public static void main(String[] args) throws Exception {
    check(Modifier.isAbstract(Path2D.class.getMethod("trimToSize").getModifiers()));
    for (Path2D path : new Path2D[]{new Path2D.Double(), new Path2D.Float(), new GeneralPath()}) {
      path.trimToSize();
      check(path.getBounds2D().isEmpty());
      path.moveTo(0, 0);
      path.quadTo(4, 8, 8, 0);
      path.curveTo(8, -8, 0, -8, 0, 0);
      path.closePath();
      path.trimToSize();
      path.trimToSize();
      Rectangle2D r = path.getBounds2D();
      close(r.getMaxX(), 8);
      close(r.getMinY(), -6);
      close(r.getMaxY(), 4);
      path.lineTo(12, 1);
      check(path.getCurrentPoint().getX() == 12);
      path.reset();
      path.trimToSize();
      path.moveTo(2, 3);
      check(path.getCurrentPoint().getY() == 3);
    }
    for (QuadCurve2D quad : new QuadCurve2D[]{new QuadCurve2D.Double(), new QuadCurve2D.Float()}) {
      quad.setCurve(0, 0, 4, 8, 8, 0);
      close(quad.getBounds2D().getMaxY(), 4);
    }
    for (CubicCurve2D cubic : new CubicCurve2D[]{new CubicCurve2D.Double(), new CubicCurve2D.Float()}) {
      cubic.setCurve(0, 0, 0, 8, 8, 8, 8, 0);
      close(cubic.getBounds2D().getMaxY(), 6);
    }
    System.out.println("paths|trim|append|extrema|both-precisions");

    RenderingHints.Key key = RenderingHints.KEY_RESOLUTION_VARIANT;
    RenderingHints hints = new RenderingHints(key, RenderingHints.VALUE_RESOLUTION_VARIANT_DEFAULT);
    for (Object hint : new Object[]{RenderingHints.VALUE_RESOLUTION_VARIANT_BASE,
         RenderingHints.VALUE_RESOLUTION_VARIANT_SIZE_FIT, RenderingHints.VALUE_RESOLUTION_VARIANT_DPI_FIT}) {
      check(key.isCompatibleValue(hint));
      hints.put(key, hint);
      check(hints.get(key) == hint);
    }
    check(!key.isCompatibleValue(RenderingHints.VALUE_INTERPOLATION_BILINEAR));
    try { hints.put(key, new Object()); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    System.out.println("hints|identity|validation");

    Range[] all = Range.values();
    check(all[35] == Range.SINHALA && all[36] == Range.MYANMAR_TAI_LAING);
    for (Range range : new Range[]{Range.SINHALA, Range.MYANMAR_TAI_LAING}) {
      check(Range.valueOf(range.name()) == range);
      char[] digits = "A019".toCharArray();
      NumericShaper shape = NumericShaper.getShaper(range);
      shape.shape(digits, 0, digits.length);
      int zero = range == Range.SINHALA ? 0x0de6 : 0xa9f0;
      check(digits[0] == 'A' && digits[1] == zero && digits[2] == zero + 1 && digits[3] == zero + 9);
      check(shape.getRangeSet().equals(EnumSet.of(range)));
    }
    System.out.println("numeric|enum|sinhala|myanmar");
  }
}
