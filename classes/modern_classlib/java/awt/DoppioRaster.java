package java.awt;

import java.awt.image.BufferedImage;
import java.awt.image.ColorModel;
import java.awt.image.Raster;
import java.util.Arrays;

/** Scan-convert paths, including glyph outlines, into the destination raster. */
final class DoppioRaster {
  interface Source {
    int argb(int x, int y);
  }

  private final BufferedImage target;
  private DoppioPalette palette;
  private final Source source;
  private final AlphaComposite alpha;
  private final Color xor;
  private final CompositeContext custom;
  private final BufferedImage one;
  private final BufferedImage result;

  DoppioRaster(BufferedImage target, Source source, Composite rule, Color xor, RenderingHints hints) {
    this.target = target;
    Object aa = hints.get(RenderingHints.KEY_TEXT_ANTIALIASING);
    bgr = aa == RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_HBGR || aa == RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_VBGR;
    contrast = (Integer)hints.get(RenderingHints.KEY_TEXT_LCD_CONTRAST);
    this.source = source;
    this.xor = xor;
    alpha = rule instanceof AlphaComposite ? (AlphaComposite)rule : null;
    if (alpha == null) {
      one = new BufferedImage(1, 1, BufferedImage.TYPE_INT_ARGB);
      result = new BufferedImage(1, 1, BufferedImage.TYPE_INT_ARGB);
      custom = rule.createContext(one.getColorModel(), result.getColorModel(), hints);
    } else {
      custom = null;
      one = result = null;
    }
  }

  static Source colors(PaintContext context) {
    ColorModel model = context.getColorModel();
    return (x, y) -> {
      Raster raster = context.getRaster(x, y, 1, 1);
      return model.getRGB(raster.getDataElements(raster.getMinX(), raster.getMinY(), null));
    };
  }

  void fill(Shape deviceShape, boolean antialias) {
    int samples = antialias ? 4 : 1;
    try {
      DoppioCutout spans = DoppioCutout.raster(deviceShape, samples, target.getWidth(), target.getHeight());
      int[] span = new int[4];
      if (!antialias) {
        while (spans.nextSpan(span)) {
          for (int x = span[0]; x < span[2]; x++) paint(x, span[1], 1);
        }
        return;
      }

      // Accumulate fractional coverage a single scanline at a time.
      int previous = -1, first = target.getWidth(), last = 0;
      int[] coverage = new int[target.getWidth()];
      while (spans.nextSpan(span)) {
        int row = span[1] / samples;
        if (row != previous) {
          if (previous >= 0) {
            blendRow(coverage, first, last, previous, samples);
            Arrays.fill(coverage, first, last, 0);
          }
          first = target.getWidth();
          last = 0;
          previous = row;
        }
        first = Math.min(first, span[0] / samples);
        last = Math.max(last, (span[2] + samples - 1) / samples);
        for (int x = span[0]; x < span[2]; x++) coverage[x / samples]++;
      }
      if (previous >= 0) blendRow(coverage, first, last, previous, samples);
    } finally {
      if (custom != null) custom.dispose();
    }
  }

  private void blendRow(int[] coverage, int first, int last, int row, int samples) {
    for (int x = first; x < last; x++) {
      if (coverage[x] != 0) paint(x, row, (float)coverage[x] / (samples * samples));
    }
  }

  // Java2D coverage is an eight-bit mask. Round after each product in
  // premultiplied space, then convert back to the image's ARGB encoding.
  private static int multiply(int a, int b) { return (a * b + 127) / 255; }
  private static final int[] reciprocal = new int[256];
  static {
    for (int i = 1; i <= 255; i++) reciprocal[i] = (int)Math.round(255.0 * 16777216.0 / i);
  }
  private static int straight(int value, int opacity) {
    if (value >= opacity) return 255;
    return (value * reciprocal[opacity] + 0x800000) >>> 24;
  }

  private int gray(int argb) {
    int value = 299 * (argb >>> 16 & 255) + 587 * (argb >>> 8 & 255) + 114 * (argb & 255);
    if (target.getType() == BufferedImage.TYPE_USHORT_GRAY) value *= 257;
    return (value + 500) / 1000;
  }

  private void writeColor(int x, int y, int argb) {
    switch (target.getType()) {
      case BufferedImage.TYPE_BYTE_GRAY:
      case BufferedImage.TYPE_USHORT_GRAY:
        target.getRaster().setSample(x, y, 0, gray(argb));
        return;
      case BufferedImage.TYPE_USHORT_555_RGB:
      case BufferedImage.TYPE_USHORT_565_RGB:
        int bits = target.getType() == BufferedImage.TYPE_USHORT_565_RGB ? 2 : 3;
        target.getRaster().setPixel(x, y,
            new int[]{argb >>> 19 & 31, (argb >>> 8 & 255) >> bits, argb >>> 3 & 31});
        return;
      case BufferedImage.TYPE_INT_ARGB_PRE:
      case BufferedImage.TYPE_4BYTE_ABGR_PRE:
        int a = argb >>> 24;
        int scale = a + (a >>> 7);
        target.getRaster().setPixel(x, y, new int[]{(argb >>> 16 & 255) * scale >> 8,
            (argb >>> 8 & 255) * scale >> 8, (argb & 255) * scale >> 8, a});
        return;
      default:
        target.setRGB(x, y, argb);
    }
  }

  private int destination(int x, int y) {
    int type = target.getType();
    if (type != BufferedImage.TYPE_USHORT_565_RGB && type != BufferedImage.TYPE_USHORT_555_RGB)
      return target.getRGB(x, y);
    // Java2D expands the packed five/six-bit channels by repeating their
    // most significant bits when compositing onto a short surface.
    int[] c = target.getRaster().getPixel(x, y, (int[])null);
    int red = c[0] << 3 | c[0] >> 2;
    int green = type == BufferedImage.TYPE_USHORT_565_RGB ? c[1] << 2 | c[1] >> 4 : c[1] << 3 | c[1] >> 2;
    int blue = c[2] << 3 | c[2] >> 2;
    return 0xff000000 | red << 16 | green << 8 | blue;
  }

  private void textPixel(int x, int y, int coverage, boolean monochrome) {
    int rule = alpha.getRule();
    if (rule == AlphaComposite.DST) return;
    int src = source.argb(x, y);
    int sa = multiply(src >>> 24, Math.round(alpha.getAlpha() * 255));
    // Binary glyphs copy pixels directly. Java2D's antialiased copy path
    // treats the resolved source color as a source-over coverage mask.
    boolean copy = rule == AlphaComposite.CLEAR || rule == AlphaComposite.SRC;
    if (copy) {
      if (rule == AlphaComposite.CLEAR) sa = 0;
      if (monochrome) {
        writeColor(x, y, sa == 0 ? 0 : (sa << 24) | (src & 0xffffff));
        return;
      }
      rule = AlphaComposite.SRC_OVER;
    }
    int foreground = coverage;
    int remaining = 255 - multiply(sa, coverage);
    if (rule != AlphaComposite.SRC_OVER) {
      int da = destination(x, y) >>> 24;
      int fs, fd;
      switch (rule) {
        case AlphaComposite.DST_OVER: fs = 255 - da; fd = 255; break;
        case AlphaComposite.SRC_IN: fs = da; fd = 0; break;
        case AlphaComposite.DST_IN: fs = 0; fd = sa; break;
        case AlphaComposite.SRC_OUT: fs = 255 - da; fd = 0; break;
        case AlphaComposite.DST_OUT: fs = 0; fd = 255 - sa; break;
        case AlphaComposite.SRC_ATOP: fs = da; fd = 255 - sa; break;
        case AlphaComposite.DST_ATOP: fs = 255 - da; fd = sa; break;
        case AlphaComposite.XOR: fs = 255 - da; fd = 255 - sa; break;
        default: throw new IllegalArgumentException("Unknown text composite");
      }
      foreground = multiply(fs, coverage);
      remaining = 255 - coverage + multiply(fd, coverage);
      if (foreground == 0 && remaining == 255) return;
    }
    int covered = multiply(sa, foreground);
    if (covered == 255) {
      writeColor(x, y, src);
      return;
    }
    int type = target.getType();
    if (type == BufferedImage.TYPE_BYTE_GRAY || type == BufferedImage.TYPE_USHORT_GRAY) {
      int previous = target.getRaster().getSample(x, y, 0);
      int red = src >>> 16 & 255, green = src >>> 8 & 255, blue = src & 255;
      int value;
      if (type == BufferedImage.TYPE_USHORT_GRAY) {
        int intensity = (19672 * red + 38621 * green + 7500 * blue) >>> 8;
        int premult = (intensity * sa) / 255;
        int mask = foreground * 257;
        int rest = rule == AlphaComposite.SRC_OVER ? 65535 - mask * sa / 255 : remaining * 257;
        value = (int)((premult * (double)mask + previous * (double)rest) / 65535);
      } else {
        int intensity = (77 * red + 150 * green + 29 * blue + 128) >>> 8;
        value = multiply(multiply(intensity, sa), foreground) + multiply(previous, remaining);
      }
      target.getRaster().setSample(x, y, 0, value);
      return;
    }
    if (type == BufferedImage.TYPE_INT_ARGB_PRE || type == BufferedImage.TYPE_4BYTE_ABGR_PRE) {
      int[] channels = target.getRaster().getPixel(x, y, (int[])null);
      for (int i = 0; i < 3; i++) {
        int premultiplied = multiply(src >>> (16 - 8 * i) & 255, sa);
        channels[i] = multiply(premultiplied, foreground) + multiply(channels[i], remaining);
      }
      channels[3] = covered + multiply(channels[3], remaining);
      target.getRaster().setPixel(x, y, channels);
      return;
    }
    int dst = destination(x, y);
    int back = multiply(dst >>> 24, remaining);
    int total = covered + back;
    int result = total << 24;
    if (total != 0) {
      for (int shift = 0; shift < 24; shift += 8) {
        int channel = src >>> shift & 255;
        int first = copy ? multiply(channel, covered) : multiply(multiply(channel, sa), foreground);
        int second = multiply(dst >>> shift & 255, back);
        result |= straight(first + second, total) << shift;
      }
    }
    if (type == BufferedImage.TYPE_BYTE_INDEXED && target.getTransparency() == Transparency.OPAQUE) {
      if (palette == null) palette = DoppioPalette.forModel((java.awt.image.IndexColorModel)target.getColorModel());
      target.getRaster().setSample(x, y, 0, palette.index(result, x, y));
    } else if (type == BufferedImage.TYPE_USHORT_565_RGB || type == BufferedImage.TYPE_USHORT_555_RGB) {
      writeColor(x, y, result);
    } else target.setRGB(x, y, result);
  }

  private final boolean bgr;
  private final int contrast;
  private int[] gamma, inverse;

  private void lcd(int x, int y, int a, int b, int c) {
    if ((a | b | c) == 0) return;
    if ((a & b & c) == 255) {
      target.setRGB(x, y, source.argb(x, y));
      return;
    }
    if (gamma == null) {
      gamma = new int[256];
      inverse = new int[256];
      for (int i = 0; i < 256; i++) {
        gamma[i] = (int)(255 * Math.pow(i / 255.0, contrast / 100.0));
        inverse[i] = (int)(255 * Math.pow(i / 255.0, 100.0 / contrast));
      }
    }
    int src = source.argb(x, y), dst = target.getRGB(x, y);
    int result = 0xff000000;
    for (int shift = 0; shift < 24; shift += 8) {
      int factor = shift == 8 ? b : (shift == 16) != bgr ? a : c;
      int level = multiply(gamma[src >>> shift & 255], factor) + multiply(gamma[dst >>> shift & 255], 255 - factor);
      result |= inverse[level] << shift;
    }
    target.setRGB(x, y, result);
  }

  private static int sample(byte[] samples, int row, int length, int subpixel) {
    return subpixel < 0 || subpixel >= length ? 0 : samples[row + subpixel] & 255;
  }

  void glyph(sun.font.DoppioGlyphRaster.Mask mask, int x, int y, int phase, Shape clip) {
    int left = x + mask.left, top = y + mask.top;
    int width = Math.min(mask.width + (phase == 0 ? 0 : 1), target.getWidth() - left);
    int height = Math.min(mask.height, target.getHeight() - top);
    for (int v = Math.max(0, -top); v < height; v++) {
      int row = v * mask.width;
      for (int u = Math.max(0, -left); u < width; u++) {
        if (clip != null && !clip.contains(left + u + 0.5, top + v + 0.5)) continue;
        if (mask.horizontal && phase != 0) {
          int at = u * 3 - phase;
          int length = mask.width * 3;
          lcd(left + u, top + v, sample(mask.samples, row * 3, length, at),
              sample(mask.samples, row * 3, length, at + 1), sample(mask.samples, row * 3, length, at + 2));
        } else if (mask.horizontal || mask.vertical) {
          int offset = mask.horizontal ? (row + u) * 3 : row * 3 + u;
          int stride = mask.horizontal ? 1 : mask.width;
          lcd(left + u, top + v, mask.samples[offset] & 255, mask.samples[offset + stride] & 255,
              mask.samples[offset + 2 * stride] & 255);
        } else {
          int coverage = mask.samples[row + u] & 255;
          if (coverage > 0) textPixel(left + u, top + v, coverage, mask.monochrome);
        }
      }
    }
  }

  private void paint(int x, int y, float coverage) {
    int src = source.argb(x, y);
    if (alpha != null && coverage == 1 && xor == null && alpha.getAlpha() == 1 &&
        (alpha.getRule() == AlphaComposite.SRC || alpha.getRule() == AlphaComposite.SRC_OVER && src >>> 24 == 255)) {
      writeColor(x, y, src);
      return;
    }
    int dst = target.getRGB(x, y);
    if (xor != null) {
      target.setRGB(x, y, dst ^ ((src ^ xor.getRGB()) & 0xffffff));
    } else if (custom != null) {
      one.setRGB(0, 0, src);
      result.setRGB(0, 0, dst);
      custom.compose(one.getRaster(), result.getRaster(), result.getRaster());
      target.setRGB(x, y, mix(result.getRGB(0, 0), dst, AlphaComposite.Src, coverage));
    } else {
      target.setRGB(x, y, mix(src, dst, alpha, coverage));
    }
  }

  static int interpolate(Source source, Rectangle region, double u, double v) {
    double x = Math.max(region.x, Math.min(region.x + region.width - 1, u));
    double y = Math.max(region.y, Math.min(region.y + region.height - 1, v));
    int left = (int)x, top = (int)y;
    int right = Math.min(left + 1, region.x + region.width - 1);
    int bottom = Math.min(top + 1, region.y + region.height - 1);
    int a = source.argb(left, top), b = source.argb(right, top);
    int c = source.argb(left, bottom), d = source.argb(right, bottom);
    double dx = x - left, dy = y - top;
    double wa = (a >>> 24) * (1 - dx) * (1 - dy), wb = (b >>> 24) * dx * (1 - dy);
    double wc = (c >>> 24) * (1 - dx) * dy, wd = (d >>> 24) * dx * dy;
    double opacity = wa + wb + wc + wd;
    if (opacity <= 0) return 0;
    int pixel = (int)Math.round(opacity) << 24;
    for (int shift = 0; shift < 24; shift += 8) {
      double value = (a >>> shift & 255) * wa + (b >>> shift & 255) * wb +
          (c >>> shift & 255) * wc + (d >>> shift & 255) * wd;
      pixel |= (int)Math.round(value / opacity) << shift;
    }
    return pixel;
  }

  static int mix(int src, int dst, AlphaComposite composite, float coverage) {
    // Apply the Porter-Duff factors to premultiplied channels, then blend
    // the covered part of the pixel with the untouched destination.
    float as = (src >>> 24) / 255f * composite.getAlpha();
    float ad = (dst >>> 24) / 255f;
    float fs, fd;
    switch (composite.getRule()) {
      case AlphaComposite.CLEAR: fs = fd = 0; break;
      case AlphaComposite.SRC: fs = 1; fd = 0; break;
      case AlphaComposite.DST: return dst;
      case AlphaComposite.SRC_OVER: fs = 1; fd = 1 - as; break;
      case AlphaComposite.DST_OVER: fs = 1 - ad; fd = 1; break;
      case AlphaComposite.SRC_IN: fs = ad; fd = 0; break;
      case AlphaComposite.DST_IN: fs = 0; fd = as; break;
      case AlphaComposite.SRC_OUT: fs = 1 - ad; fd = 0; break;
      case AlphaComposite.DST_OUT: fs = 0; fd = 1 - as; break;
      case AlphaComposite.SRC_ATOP: fs = ad; fd = 1 - as; break;
      case AlphaComposite.DST_ATOP: fs = 1 - ad; fd = as; break;
      case AlphaComposite.XOR: fs = 1 - ad; fd = 1 - as; break;
      default: throw new IllegalArgumentException("Unknown compositing rule");
    }
    float left = as * fs * coverage, right = ad * (fd * coverage + 1 - coverage);
    float opacity = left + right;
    if (opacity <= 0) return 0;
    int pixel = Math.min(255, Math.round(opacity * 255)) << 24;
    for (int shift = 0; shift < 24; shift += 8) {
      float channel = ((src >>> shift & 255) * left + (dst >>> shift & 255) * right) / opacity;
      pixel |= Math.min(255, Math.round(channel)) << shift;
    }
    return pixel;
  }
}
