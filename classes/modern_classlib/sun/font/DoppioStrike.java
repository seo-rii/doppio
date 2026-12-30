package sun.font;

import java.awt.Rectangle;
import java.awt.geom.AffineTransform;
import java.awt.geom.GeneralPath;
import java.awt.geom.NoninvertibleTransformException;
import java.awt.geom.Point2D;
import java.awt.geom.PathIterator;
import java.awt.geom.Rectangle2D;
import java.nio.ByteBuffer;

/** A size- and transform-specific view of the SDK's OpenType reader. */
final class DoppioStrike extends FontStrike {
  private final TrueTypeFont face;
  private final ByteBuffer widths;
  private final ByteBuffer hinted;
  private final int metricsCount;
  private final int units;
  private final AffineTransform user;
  private final AffineTransform device;
  private final AffineTransform inverse;
  private DoppioGlyphs contours;
  private DoppioGlyphRaster images;
  private DoppioOpenType tables;

  DoppioStrike(TrueTypeFont face, FontStrikeDesc description) {
    this.face = face;
    this.desc = description;
    ByteBuffer head = face.getTableBuffer(0x68656164); // head
    ByteBuffer horizontal = face.getTableBuffer(0x68686561); // hhea
    widths = face.getTableBuffer(0x686d7478); // hmtx
    units = head.getShort(18) & 0xffff;
    metricsCount = horizontal.getShort(34) & 0xffff;
    if (units < 16 || units > 16384 || metricsCount == 0 || widths == null || metricsCount * 4 > widths.limit())
      throw new InternalError("Invalid TrueType horizontal metrics");

    hinted = deviceWidths(description);

    // glyphTx maps em units to device space. Swing requests advances in
    // user space, while non-fractional advances are rounded on the device.
    device = new AffineTransform(desc.glyphTx);
    device.scale(1.0 / units, -1.0 / units);
    AffineTransform undo;
    try {
      undo = desc.devTx.createInverse();
    } catch (NoninvertibleTransformException singular) {
      undo = new AffineTransform();
    }
    inverse = undo;
    user = new AffineTransform(inverse);
    user.concatenate(device);
    user.setTransform(user.getScaleX(), user.getShearY(), user.getShearX(), user.getScaleY(), 0, 0);
    if (DoppioFontManager.syntheticItalic(face, desc.style)) device.shear(0.2, 0);

    int top = horizontal.getShort(4);
    int bottom = horizontal.getShort(6);
    int gap = horizontal.getShort(8);
    // USE_TYPO_METRICS selects the OS/2 typographic values over hhea.
    ByteBuffer os = face.getTableBuffer(0x4f532f32);
    if (os != null && os.limit() >= 74 && ((os.getShort(62) & 0x80) != 0 || (top == 0 && bottom == 0))) {
      top = os.getShort(68);
      bottom = os.getShort(70);
      gap = os.getShort(72);
    }
    Point2D.Float asc = vector(user, 0, top);
    Point2D.Float descender = vector(user, 0, bottom);
    Point2D.Float leading = vector(user, 0, -gap);
    Point2D.Float maximum = vector(device, horizontal.getShort(10) & 0xffff, 0);
    maximum.setLocation(Math.round(maximum.x), Math.round(maximum.y));
    inverse.deltaTransform(maximum, maximum);
    strikeMetrics = new StrikeMetrics(asc.x, asc.y, descender.x, descender.y,
        1, 0, leading.x, leading.y, maximum.x, maximum.y);
  }

  // OpenType hdmx stores grid-fitted advances for unrotated square pixels.
  // Fractional requests use the design advances.
  private ByteBuffer deviceWidths(FontStrikeDesc description) {
    AffineTransform tx = description.glyphTx;
    int size = (int)Math.round(tx.getScaleY());
    if (description.fmHint == 2 || size <= 0 || size > 255 || tx.getScaleX() != tx.getScaleY() ||
        tx.getShearY() != 0 || tx.getShearX() != 0) return null;
    ByteBuffer data = DoppioFontManager.INSTANCE.deviceMetrics(face);
    if (data == null || data.limit() < 8 || data.getShort(0) != 0) return null;
    int records = data.getShort(2) & 0xffff;
    int stride = data.getInt(4);
    if (stride < getNumGlyphs() + 2 || records > (data.limit() - 8) / stride) return null;
    for (int i = 0; i < records; i++) {
      int start = 8 + i * stride;
      if ((data.get(start) & 255) == size) {
        ByteBuffer row = data.duplicate();
        row.position(start + 2);
        row.limit(start + 2 + getNumGlyphs());
        return row.slice();
      }
    }
    return null;
  }

  private static Point2D.Float vector(AffineTransform transform, float x, float y) {
    Point2D.Float result = new Point2D.Float(x, y);
    transform.deltaTransform(result, result);
    return result;
  }

  public int getNumGlyphs() { return face.getNumGlyphs(); }
  StrikeMetrics getFontMetrics() { return strikeMetrics; }

  Point2D.Float getGlyphMetrics(int glyph) {
    if (glyph == 0xffff || glyph == 0xfffe) return new Point2D.Float();
    if (glyph < 0 || glyph >= getNumGlyphs()) glyph = face.getMissingGlyphCode();
    // The trailing left side bearings share the last full advance entry.
    int advance = widths.getShort(4 * Math.min(glyph, metricsCount - 1)) & 0xffff;
    Point2D.Float position = vector(device, advance, 0);
    if (hinted != null) {
      position.x = hinted.get(glyph) & 255;
    } else {
      // The scaler quantizes the em to 26.6 and the matrix to 16.16.
      // Reusing its width keeps fractional text on the same pixel grid.
      DoppioGlyphRaster.Mask bitmap = raster().mask(glyph);
      if (bitmap != null) position.setLocation(bitmap.advanceX, bitmap.advanceY);
      else if (desc.fmHint != 2) {
        if (position.y == 0) position.x = Math.round(position.x);
        else if (position.x == 0) position.y = Math.round(position.y);
      }
    }
    inverse.deltaTransform(position, position);
    return position;
  }

  Point2D.Float getCharMetrics(char ch) { return getGlyphMetrics(face.charToGlyph(ch)); }
  float getGlyphAdvance(int glyph) { return getGlyphMetrics(glyph).x; }
  float getCodePointAdvance(int cp) { return getGlyphAdvance(face.charToGlyph(cp)); }

  synchronized DoppioOpenType layoutTables() {
    if (tables == null) tables = new DoppioOpenType(face);
    return tables;
  }

  Point2D.Float translateUnits(int value) { return vector(user, value, 0); }
  Point2D.Float translateUnits(int x, int y) { return vector(user, x, y); }

  private synchronized DoppioGlyphs glyphs() {
    if (contours == null) contours = new DoppioGlyphs(face);
    return contours;
  }

  private static float grid(float value) {
    return Math.copySign(Math.round(Math.abs(value) * 64) / 64.0f, value);
  }

  private GeneralPath deviceOutline(int glyph) {
    GeneralPath scaled = raster().outline(glyph);
    if (scaled != null) return scaled;
    // The Java outline reader remains available for TrueType fallback.
    // TrueType's 26.6 outline grid is in device coordinates. Keep the pen
    // origin separate so the glyph advance can retain subpixel precision.
    PathIterator it = glyphs().outline(glyph).getPathIterator(device);
    GeneralPath result = new GeneralPath();
    float[] p = new float[6];
    while (!it.isDone()) {
      switch (it.currentSegment(p)) {
        case PathIterator.SEG_MOVETO: result.moveTo(grid(p[0]), grid(p[1])); break;
        case PathIterator.SEG_LINETO: result.lineTo(grid(p[0]), grid(p[1])); break;
        case PathIterator.SEG_QUADTO: result.quadTo(grid(p[0]), grid(p[1]), grid(p[2]), grid(p[3])); break;
        case PathIterator.SEG_CLOSE: result.closePath(); break;
        default: throw new IllegalStateException("Unexpected TrueType segment");
      }
      it.next();
    }
    return result;
  }

  GeneralPath getGlyphOutline(int glyph, float x, float y) {
    GeneralPath path = deviceOutline(glyph);
    AffineTransform transform = AffineTransform.getTranslateInstance(x, y);
    transform.concatenate(inverse);
    transform.translate(desc.devTx.getTranslateX(), desc.devTx.getTranslateY());
    path.transform(transform);
    return path;
  }

  GeneralPath getGlyphVectorOutline(int[] glyphs, float x, float y) {
    GeneralPath path = new GeneralPath();
    for (int glyph : glyphs) {
      path.append(getGlyphOutline(glyph, x, y), false);
      Point2D.Float step = getGlyphMetrics(glyph);
      x += step.x;
      y += step.y;
    }
    return path;
  }

  Rectangle2D.Float getGlyphOutlineBounds(int glyph) {
    if (desc.devTx.isIdentity()) {
      Rectangle2D.Float scaled = raster().bounds(glyph);
      if (scaled != null) return scaled;
    }
    Rectangle2D.Float bounds = new Rectangle2D.Float();
    bounds.setRect(getGlyphOutline(glyph, 0, 0).getBounds2D());
    return bounds;
  }

  synchronized DoppioGlyphRaster raster() {
    if (images == null) images = new DoppioGlyphRaster(face, desc);
    return images;
  }

  void getGlyphImageBounds(int glyph, Point2D.Float origin, Rectangle bounds) {
    DoppioGlyphRaster.Mask image = raster().mask(glyph);
    if (image != null) {
      bounds.setBounds(Math.round(origin.x) + image.left, Math.round(origin.y) + image.top, image.width, image.height);
      return;
    }
    GeneralPath path = deviceOutline(glyph);
    if (path.getCurrentPoint() == null) {
      bounds.setBounds(Math.round(origin.x), Math.round(origin.y), 0, 0);
      return;
    }
    path.transform(AffineTransform.getTranslateInstance(Math.round(origin.x), Math.round(origin.y)));
    bounds.setBounds(path.getBounds());
  }

  // Only a platform rasterizer can supply addresses for a native blitter.
  long getGlyphImagePtr(int glyph) {
    throw new UnsupportedOperationException("Headless vector fonts have no native glyph pointer");
  }
  void getGlyphImagePtrs(int[] glyphs, long[] images, int count) {
    for (int i = 0; i < count; i++) images[i] = getGlyphImagePtr(glyphs[i]);
  }
}
