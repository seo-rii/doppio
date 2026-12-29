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
  private final Source source;
  private final AlphaComposite alpha;
  private final Color xor;
  private final CompositeContext custom;
  private final BufferedImage one;
  private final BufferedImage result;

  DoppioRaster(BufferedImage target, Source source, Composite rule, Color xor, RenderingHints hints) {
    this.target = target;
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

  private void paint(int x, int y, float coverage) {
    int src = source.argb(x, y);
    if (alpha != null && coverage == 1 && xor == null && alpha.getAlpha() == 1 &&
        (alpha.getRule() == AlphaComposite.SRC || alpha.getRule() == AlphaComposite.SRC_OVER && src >>> 24 == 255)) {
      target.setRGB(x, y, src);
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
