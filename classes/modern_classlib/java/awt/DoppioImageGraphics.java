package java.awt;

import java.awt.font.FontRenderContext;
import java.awt.font.GlyphVector;
import java.awt.font.TextLayout;
import java.awt.geom.*;
import java.awt.image.*;
import java.awt.image.renderable.RenderableImage;
import java.text.AttributedCharacterIterator;
import java.util.Map;
import java.util.Objects;
import sun.font.DoppioGlyphRaster;
import sun.font.FontDesignMetrics;

/** Headless BufferedImage graphics. Fonts and shapes share a scan converter. */
final class DoppioImageGraphics extends Graphics2D {
  private final BufferedImage image;
  private final GraphicsConfiguration configuration;
  private AffineTransform transform = new AffineTransform();
  private RenderingHints hints = new RenderingHints(null);
  private Area clip;
  private Font font = new Font(Font.DIALOG, Font.PLAIN, 12);
  private Paint paint = Color.WHITE;
  private Color color = Color.WHITE;
  private Color background = Color.BLACK;
  private Color xor;
  private Composite composite = AlphaComposite.SrcOver;
  private Stroke stroke = new BasicStroke();
  private boolean disposed;

  DoppioImageGraphics(BufferedImage image) {
    this.image = Objects.requireNonNull(image, "image");
    configuration = new Configuration(image);
    defaults();
  }

  private DoppioImageGraphics(DoppioImageGraphics other) {
    image = other.image;
    configuration = other.configuration;
    transform = other.getTransform();
    hints = other.getRenderingHints();
    clip = other.clip == null ? null : new Area(other.clip);
    font = other.font;
    paint = other.paint;
    color = other.color;
    background = other.background;
    xor = other.xor;
    composite = other.composite;
    stroke = other.stroke;
    disposed = other.disposed;
  }

  private static final class Configuration extends GraphicsConfiguration {
    final BufferedImage image;
    final GraphicsDevice device = new GraphicsDevice() {
      public int getType() { return TYPE_IMAGE_BUFFER; }
      public String getIDstring() { return "BufferedImage"; }
      public GraphicsConfiguration[] getConfigurations() { return new GraphicsConfiguration[]{Configuration.this}; }
      public GraphicsConfiguration getDefaultConfiguration() { return Configuration.this; }
    };

    Configuration(BufferedImage image) { this.image = image; }
    public GraphicsDevice getDevice() { return device; }
    public ColorModel getColorModel() { return image.getColorModel(); }
    public ColorModel getColorModel(int transparency) {
      if (getColorModel().getTransparency() == transparency) return getColorModel();
      switch (transparency) {
        case Transparency.OPAQUE: return new DirectColorModel(24, 0xff0000, 0xff00, 0xff);
        case Transparency.BITMASK: return new DirectColorModel(25, 0xff0000, 0xff00, 0xff, 0x1000000);
        case Transparency.TRANSLUCENT: return ColorModel.getRGBdefault();
        default: return null;
      }
    }
    public AffineTransform getDefaultTransform() { return new AffineTransform(); }
    public AffineTransform getNormalizingTransform() { return new AffineTransform(); }
    public Rectangle getBounds() { return new Rectangle(image.getWidth(), image.getHeight()); }
  }

  public GraphicsConfiguration getDeviceConfiguration() { return configuration; }
  public Graphics create() { return new DoppioImageGraphics(this); }
  public void dispose() { disposed = true; }
  public Paint getPaint() { return paint; }
  public void setPaint(Paint value) {
    if (value instanceof Color) setColor((Color)value);
    else if (value != null) paint = value;
  }
  public Color getColor() { return color; }
  public void setColor(Color value) { if (value != null) paint = color = value; }
  public Color getBackground() { return background; }
  public void setBackground(Color value) { background = value; }
  public Composite getComposite() { return composite; }
  public void setComposite(Composite value) {
    if (value == null) throw new IllegalArgumentException("null composite");
    xor = null;
    composite = value;
  }
  public void setPaintMode() { setComposite(AlphaComposite.SrcOver); }
  public void setXORMode(Color value) {
    if (value == null) throw new IllegalArgumentException("null XOR color");
    xor = value;
  }
  public Stroke getStroke() { return stroke; }
  public void setStroke(Stroke value) {
    if (value == null) throw new IllegalArgumentException("null stroke");
    stroke = value;
  }

  private void defaults() {
    hints.put(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_OFF);
    hints.put(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_DEFAULT);
    hints.put(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_OFF);
    hints.put(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_DEFAULT);
    hints.put(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_DEFAULT);
    hints.put(RenderingHints.KEY_TEXT_LCD_CONTRAST, 140);
  }
  public RenderingHints getRenderingHints() { return (RenderingHints)hints.clone(); }
  public Object getRenderingHint(RenderingHints.Key key) { return hints.get(key); }
  public void setRenderingHint(RenderingHints.Key key, Object value) { hints.put(key, value); }
  public void addRenderingHints(Map<?,?> values) { hints.putAll(values); }
  public void setRenderingHints(Map<?,?> values) {
    hints.clear();
    defaults();
    hints.putAll(values);
  }

  public AffineTransform getTransform() { return new AffineTransform(transform); }
  public void setTransform(AffineTransform value) { transform.setTransform(value); }
  public void transform(AffineTransform value) { transform.concatenate(value); }
  public void translate(int x, int y) { transform.translate(x, y); }
  public void translate(double x, double y) { transform.translate(x, y); }
  public void rotate(double angle) { transform.rotate(angle); }
  public void rotate(double angle, double x, double y) { transform.rotate(angle, x, y); }
  public void scale(double x, double y) { transform.scale(x, y); }
  public void shear(double x, double y) { transform.shear(x, y); }

  private Area device(Shape shape) { return new Area(transform.createTransformedShape(shape)); }
  public Shape getClip() {
    if (clip == null) return null;
    try { return transform.createInverse().createTransformedShape(clip); }
    catch (NoninvertibleTransformException singular) { return null; }
  }
  public Rectangle getClipBounds() {
    Shape bounds = getClip();
    return bounds == null ? null : bounds.getBounds();
  }
  public void setClip(Shape shape) { clip = shape == null ? null : device(shape); }
  public void setClip(int x, int y, int w, int h) { setClip(new Rectangle(x, y, w, h)); }
  public void clipRect(int x, int y, int w, int h) { clip(new Rectangle(x, y, w, h)); }
  public void clip(Shape shape) {
    if (clip == null) clip = device(shape);
    else clip.intersect(device(shape));
  }
  public boolean hit(Rectangle rect, Shape shape, boolean onStroke) {
    return transform.createTransformedShape(onStroke ? stroke.createStrokedShape(shape) : shape).intersects(rect);
  }

  public Font getFont() { return font; }
  public void setFont(Font value) { if (value != null) font = value; }
  public FontMetrics getFontMetrics(Font value) { return FontDesignMetrics.getMetrics(value, getFontRenderContext()); }
  private boolean antialias() {
    return hints.get(RenderingHints.KEY_ANTIALIASING) == RenderingHints.VALUE_ANTIALIAS_ON;
  }
  public FontRenderContext getFontRenderContext() {
    Object aa = hints.get(RenderingHints.KEY_TEXT_ANTIALIASING);
    if (aa == RenderingHints.VALUE_TEXT_ANTIALIAS_DEFAULT)
      aa = antialias() ? RenderingHints.VALUE_TEXT_ANTIALIAS_ON : RenderingHints.VALUE_TEXT_ANTIALIAS_OFF;
    AffineTransform matrix = new AffineTransform(transform.getScaleX(), transform.getShearY(), transform.getShearX(),
        transform.getScaleY(), 0, 0);
    return new FontRenderContext(matrix, aa, hints.get(RenderingHints.KEY_FRACTIONALMETRICS));
  }

  public void drawString(String text, int x, int y) { drawString(text, (float)x, (float)y); }
  public void drawString(String text, float x, float y) {
    if (text.isEmpty()) return;
    FontRenderContext context = getFontRenderContext();
    if (font.hasLayoutAttributes() || DoppioFonts.textRequiresLayout(text.toCharArray(), 0, text.length()))
      new TextLayout(text, font, context).draw(this, x, y);
    else drawGlyphVector(font.createGlyphVector(context, text), x, y);
  }
  public void drawString(AttributedCharacterIterator text, int x, int y) { drawString(text, (float)x, (float)y); }
  public void drawString(AttributedCharacterIterator text, float x, float y) {
    if (text.getBeginIndex() != text.getEndIndex()) new TextLayout(text, getFontRenderContext()).draw(this, x, y);
  }
  public void drawGlyphVector(GlyphVector vector, float x, float y) {
    if (disposed) return;
    FontRenderContext context = vector.getFontRenderContext();
    context = new FontRenderContext(getFontRenderContext().getTransform(), context.getAntiAliasingHint(),
        context.getFractionalMetricsHint());
    if (composite instanceof AlphaComposite && xor == null) {
      Object aa = context.getAntiAliasingHint();
      boolean lcd = aa == RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_HRGB ||
          aa == RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_HBGR || aa == RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_VRGB ||
          aa == RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_VBGR;
      if (lcd && (!(paint instanceof Color) || image.getTransparency() != Transparency.OPAQUE || color.getAlpha() != 255 ||
          ((AlphaComposite)composite).getAlpha() != 1 || clip != null && !clip.isRectangular()))
        context = new FontRenderContext(context.getTransform(), RenderingHints.VALUE_TEXT_ANTIALIAS_ON,
            context.getFractionalMetricsHint());
      DoppioGlyphRaster.Mask[] masks = DoppioGlyphRaster.masks(vector, context);
      if (masks != null) {
        PaintContext colors = null;
        try {
          DoppioRaster.Source source;
          if (paint instanceof Color) {
            int rgb = ((Color)paint).getRGB();
            source = (u, v) -> rgb;
          } else {
            Shape outline = vector.getOutline(x, y);
            Rectangle bounds = transform.createTransformedShape(outline).getBounds();
            colors = paint.createContext(image.getColorModel(), bounds, outline.getBounds2D(), getTransform(), getRenderingHints());
            source = DoppioRaster.colors(colors);
          }
          DoppioRaster renderer = new DoppioRaster(image, source, composite, null, hints);
          Shape deviceClip = glyphClip();
          // The Java2D glyph pipeline consumes integer offsets for pure
          // translations. Scale, rotate and shear use the full matrix.
          AffineTransform placement = transform.getType() == AffineTransform.TYPE_TRANSLATION
              ? AffineTransform.getTranslateInstance(Math.round(transform.getTranslateX()), Math.round(transform.getTranslateY()))
              : transform;
          for (int i = 0; i < masks.length; i++) {
            Point2D p = vector.getGlyphPosition(i);
            AffineTransform local = vector.getGlyphTransform(i);
            double dx = local == null ? 0 : local.getTranslateX();
            double dy = local == null ? 0 : local.getTranslateY();
            Point2D origin = new Point2D.Double(x + p.getX() + dx, y + p.getY() + dy);
            placement.transform(origin, origin);
            if (masks[i].horizontal && context.usesFractionalMetrics()) {
              // Horizontal LCD starts the pen one sixth of a pixel
              // into both axes. Only the horizontal axis has RGB thirds.
              int subpixel = (int)Math.round(origin.getX() * 3);
              renderer.glyph(masks[i], Math.floorDiv(subpixel, 3), (int)Math.floor(origin.getY() + 1.0 / 6),
                  Math.floorMod(subpixel, 3), deviceClip);
            } else {
              renderer.glyph(masks[i], (int)Math.round(origin.getX()), (int)Math.round(origin.getY()), 0, deviceClip);
            }
          }
        } finally {
          if (colors != null) colors.dispose();
        }
        return;
      }
    }
    render(vector.getOutline(x, y), paint, composite, xor, context.isAntiAliased());
  }

  private Shape glyphClip() {
    if (clip == null || clip.isRectangular()) return clip;
    // The binary clip region grid-fits endpoints before flattening device
    // curves. Move adjacent control points by the corresponding displacement.
    PathIterator edges = clip.getPathIterator(null);
    Path2D path = new Path2D.Float(edges.getWindingRule());
    double oldX = 0, oldY = 0;
    double[] p = new double[6];
    while (!edges.isDone()) {
      int kind = edges.currentSegment(p);
      if (kind == PathIterator.SEG_CLOSE) {
        path.closePath();
      } else {
        int at = kind == PathIterator.SEG_CUBICTO ? 4 : kind == PathIterator.SEG_QUADTO ? 2 : 0;
        double x = Math.floor(p[at] + 0.25) + 0.25;
        double y = Math.floor(p[at + 1] + 0.25) + 0.25;
        double dx = x - p[at], dy = y - p[at + 1];
        if (kind == PathIterator.SEG_MOVETO) path.moveTo(x, y);
        if (kind == PathIterator.SEG_LINETO) path.lineTo(x, y);
        if (kind == PathIterator.SEG_QUADTO)
          path.quadTo(p[0] + (dx + oldX) / 2, p[1] + (dy + oldY) / 2, x, y);
        if (kind == PathIterator.SEG_CUBICTO)
          path.curveTo(p[0] + oldX, p[1] + oldY, p[2] + dx, p[3] + dy, x, y);
        oldX = dx;
        oldY = dy;
      }
      edges.next();
    }
    Path2D polygon = new Path2D.Float(path.getWindingRule());
    polygon.append(path.getPathIterator(null, 1.0), false);
    return polygon;
  }

  private Shape clipped(Shape shape) {
    if (clip == null) return shape;
    Area area = new Area(shape);
    area.intersect(clip);
    return area;
  }

  private void render(Shape shape, Paint ink, Composite rule, Color exclusive, boolean smooth) {
    if (disposed) return;
    Shape destination = clipped(transform.createTransformedShape(shape));
    if (ink instanceof Color) {
      int rgb = ((Color)ink).getRGB();
      new DoppioRaster(image, (x, y) -> rgb, rule, exclusive, hints).fill(destination, smooth);
    } else {
      PaintContext context = ink.createContext(image.getColorModel(), destination.getBounds(), shape.getBounds2D(),
          getTransform(), getRenderingHints());
      try {
        new DoppioRaster(image, DoppioRaster.colors(context), rule, exclusive, hints).fill(destination, smooth);
      } finally {
        context.dispose();
      }
    }
  }

  public void fill(Shape shape) { render(shape, paint, composite, xor, antialias()); }
  public void draw(Shape shape) {
    if (stroke instanceof BasicStroke && transform.getType() <= AffineTransform.TYPE_TRANSLATION) {
      BasicStroke basic = (BasicStroke)stroke;
      if (basic.getLineWidth() == 0)
        basic = new BasicStroke(1, basic.getEndCap(), basic.getLineJoin(), basic.getMiterLimit(),
            basic.getDashArray(), basic.getDashPhase());
      // A one-pixel line at integer coordinates belongs to that pixel.
      if (hints.get(RenderingHints.KEY_STROKE_CONTROL) != RenderingHints.VALUE_STROKE_PURE &&
          basic.getLineWidth() % 2 == 1) {
        shape = AffineTransform.getTranslateInstance(0.5, 0.5).createTransformedShape(shape);
      }
      fill(basic.createStrokedShape(shape));
    } else {
      fill(stroke.createStrokedShape(shape));
    }
  }
  public void drawLine(int x, int y, int u, int v) { draw(new Line2D.Double(x, y, u, v)); }
  public void fillRect(int x, int y, int w, int h) { fill(new Rectangle(x, y, w, h)); }
  public void clearRect(int x, int y, int w, int h) {
    render(new Rectangle(x, y, w, h), background, AlphaComposite.Src, null, false);
  }
  public void drawRoundRect(int x, int y, int w, int h, int ax, int ay) {
    draw(new RoundRectangle2D.Double(x, y, w, h, ax, ay));
  }
  public void fillRoundRect(int x, int y, int w, int h, int ax, int ay) {
    fill(new RoundRectangle2D.Double(x, y, w, h, ax, ay));
  }
  public void drawOval(int x, int y, int w, int h) { draw(new Ellipse2D.Double(x, y, w, h)); }
  public void fillOval(int x, int y, int w, int h) { fill(new Ellipse2D.Double(x, y, w, h)); }
  public void drawArc(int x, int y, int w, int h, int start, int angle) {
    draw(new Arc2D.Double(x, y, w, h, start, angle, Arc2D.OPEN));
  }
  public void fillArc(int x, int y, int w, int h, int start, int angle) {
    fill(new Arc2D.Double(x, y, w, h, start, angle, Arc2D.PIE));
  }
  public void drawPolyline(int[] x, int[] y, int n) {
    if (n <= 0) return;
    Path2D path = new Path2D.Double();
    path.moveTo(x[0], y[0]);
    for (int i = 1; i < n; i++) path.lineTo(x[i], y[i]);
    draw(path);
  }
  public void drawPolygon(int[] x, int[] y, int n) { draw(new Polygon(x, y, n)); }
  public void fillPolygon(int[] x, int[] y, int n) { fill(new Polygon(x, y, n)); }

  public void copyArea(int x, int y, int width, int height, int dx, int dy) {
    if (disposed || width <= 0 || height <= 0) return;
    if (transform.getShearX() != 0 || transform.getShearY() != 0)
      throw new InternalError("transformed copyArea not implemented");
    Rectangle source = transform.createTransformedShape(new Rectangle(x, y, width, height)).getBounds();
    source = source.intersection(configuration.getBounds());
    if (source.isEmpty()) return;
    Point2D delta = transform.deltaTransform(new Point2D.Double(dx, dy), null);
    int ox = (int)Math.round(delta.getX()), oy = (int)Math.round(delta.getY());
    // A copy may overlap its source, so read the rectangle before writing.
    int[] pixels = image.getRGB(source.x, source.y, source.width, source.height, null, 0, source.width);
    Rectangle into = new Rectangle(source);
    into.translate(ox, oy);
    int stride = source.width;
    new DoppioRaster(image, (u, v) -> pixels[(v - into.y) * stride + u - into.x],
        composite, xor, hints).fill(clipped(into), false);
  }

  public boolean drawImage(Image source, int x, int y, ImageObserver observer) {
    return drawImage(source, x, y, null, observer);
  }
  public boolean drawImage(Image source, int x, int y, Color bg, ImageObserver observer) {
    return blit(source, AffineTransform.getTranslateInstance(x, y), null, bg, observer);
  }
  public boolean drawImage(Image source, int x, int y, int w, int h, ImageObserver observer) {
    return drawImage(source, x, y, w, h, null, observer);
  }
  public boolean drawImage(Image source, int x, int y, int w, int h, Color bg, ImageObserver observer) {
    if (source == null || w == 0 || h == 0) return true;
    int sw = source.getWidth(observer), sh = source.getHeight(observer);
    if (sw < 0 || sh < 0) return false;
    return drawImage(source, x, y, x + w, y + h, 0, 0, sw, sh, bg, observer);
  }
  public boolean drawImage(Image source, int x, int y, int u, int v, int a, int b, int c, int d,
                           ImageObserver observer) {
    return drawImage(source, x, y, u, v, a, b, c, d, null, observer);
  }
  public boolean drawImage(Image source, int x, int y, int u, int v, int a, int b, int c, int d,
                           Color bg, ImageObserver observer) {
    if (a == c || b == d || x == u || y == v) return true;
    AffineTransform placement = AffineTransform.getTranslateInstance(x, y);
    placement.scale((u - (double)x) / (c - (double)a), (v - (double)y) / (d - (double)b));
    placement.translate(-(double)a, -(double)b);
    Rectangle crop = new Rectangle(a, b, 0, 0);
    crop.add(c, d);
    return blit(source, placement, crop, bg, observer);
  }
  public boolean drawImage(Image source, AffineTransform placement, ImageObserver observer) {
    return blit(source, placement, null, null, observer);
  }
  public void drawImage(BufferedImage source, BufferedImageOp operation, int x, int y) {
    if (source != null) drawImage(operation == null ? source : operation.filter(source, null), x, y, null);
  }
  public void drawRenderedImage(RenderedImage source, AffineTransform placement) {
    if (source == null) return;
    if (source instanceof BufferedImage) {
      drawImage((BufferedImage)source, placement, null);
      return;
    }
    ColorModel model = source.getColorModel();
    WritableRaster raster = source.copyData(null).createWritableTranslatedChild(0, 0);
    AffineTransform at = new AffineTransform(placement);
    at.translate(source.getMinX(), source.getMinY());
    drawImage(new BufferedImage(model, raster, model.isAlphaPremultiplied(), null), at, null);
  }
  public void drawRenderableImage(RenderableImage source, AffineTransform placement) {
    if (source == null) return;
    AffineTransform device = getTransform();
    device.concatenate(placement);
    RenderedImage rendered = source.createRendering(new java.awt.image.renderable.RenderContext(device, hints));
    try {
      drawRenderedImage(rendered, transform.createInverse());
    } catch (NoninvertibleTransformException singular) {
      // A singular transform has no drawable area.
    }
  }

  private boolean blit(Image source, AffineTransform placement, Rectangle crop, Color bg, ImageObserver observer) {
    if (disposed || source == null) return true;
    int w = source.getWidth(observer), h = source.getHeight(observer);
    if (w < 0 || h < 0) return false;
    Rectangle bounds = new Rectangle(w, h);
    Rectangle region = crop == null ? bounds : bounds.intersection(crop);
    if (region.isEmpty()) return true;
    AffineTransform device = getTransform();
    device.concatenate(placement);
    Shape destination = clipped(device.createTransformedShape(region));
    if (!destination.intersects(configuration.getBounds())) return true;
    AffineTransform inverse;
    try { inverse = device.createInverse(); }
    catch (NoninvertibleTransformException singular) { return true; }

    DoppioRaster.Source read;
    if (source instanceof BufferedImage && ((BufferedImage)source).getRaster().getDataBuffer() != image.getRaster().getDataBuffer()) {
      read = ((BufferedImage)source)::getRGB;
    } else {
      int[] pixels = new int[Math.multiplyExact(region.width, region.height)];
      if (source instanceof BufferedImage) {
        ((BufferedImage)source).getRGB(region.x, region.y, region.width, region.height, pixels, 0, region.width);
      } else {
        PixelGrabber grab = new PixelGrabber(source, region.x, region.y, region.width, region.height, pixels, 0, region.width);
        grab.startGrabbing();
        if ((grab.getStatus() & (ImageObserver.ALLBITS | ImageObserver.FRAMEBITS)) == 0) {
          grab.abortGrabbing();
          Toolkit.getDefaultToolkit().prepareImage(source, -1, -1, observer);
          return false;
        }
      }
      read = (x, y) -> pixels[(y - region.y) * region.width + x - region.x];
    }

    Object mode = hints.get(RenderingHints.KEY_INTERPOLATION);
    boolean linear = mode == RenderingHints.VALUE_INTERPOLATION_BILINEAR ||
        mode == RenderingHints.VALUE_INTERPOLATION_BICUBIC ||
        mode == null && hints.get(RenderingHints.KEY_RENDERING) == RenderingHints.VALUE_RENDER_QUALITY;
    Point2D.Double sample = new Point2D.Double();
    new DoppioRaster(image, (x, y) -> {
      sample.setLocation(x + 0.5, y + 0.5);
      inverse.transform(sample, sample);
      int pixel = linear ? DoppioRaster.interpolate(read, region, sample.x - 0.5, sample.y - 0.5)
          : read.argb(Math.min(region.x + region.width - 1, Math.max(region.x, (int)sample.x)),
                      Math.min(region.y + region.height - 1, Math.max(region.y, (int)sample.y)));
      return bg == null ? pixel : DoppioRaster.mix(pixel, bg.getRGB(), AlphaComposite.SrcOver, 1);
    }, composite, xor, hints).fill(destination, false);
    return true;
  }
}
