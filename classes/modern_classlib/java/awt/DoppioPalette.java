package java.awt;

import java.awt.image.IndexColorModel;
import java.util.Map;
import java.util.WeakHashMap;

/** Inverse palette and ordered color quantization for indexed glyph masks. */
final class DoppioPalette {
  private static final Map<IndexColorModel, DoppioPalette> cache = new WeakHashMap<>();

  static synchronized DoppioPalette forModel(IndexColorModel model) {
    DoppioPalette palette = cache.get(model);
    if (palette == null) {
      palette = new DoppioPalette(model);
      cache.put(model, palette);
    }
    return palette;
  }

  private final short[] colors = new short[32 * 32 * 32];
  private boolean primaries = true;

  private DoppioPalette(IndexColorModel model) {
    // Quantize the palette to five bits per channel. Start at alternate
    // ends to give high and low entries the same priority at tied colors.
    int count = model.getMapSize();
    int[] queue = new int[colors.length];
    int end = 0;
    for (int n = 0; n < count; n++) {
      int index = (n & 1) == 0 ? n / 2 : count - 1 - n / 2;
      int rgb = model.getRGB(index);
      int cell = (rgb >>> 9 & 0x7c00) | (rgb >>> 6 & 0x3e0) | (rgb >>> 3 & 31);
      if (colors[cell] == 0) {
        colors[cell] = (short)(index + 1);
        queue[end++] = cell;
      }
    }
    // Multi-source breadth-first distance in the RGB cube. Process each
    // frontier in reverse insertion order for the Java2D tie convention.
    int start = 0;
    while (start < end) {
      int limit = end;
      for (int i = limit - 1; i >= start; i--) {
        int cell = queue[i];
        for (int step = 1024; step > 0; step >>= 5) {
          int level = cell / step & 31;
          if (level < 31 && colors[cell + step] == 0) {
            colors[cell + step] = colors[cell];
            queue[end++] = cell + step;
          }
          if (level > 0 && colors[cell - step] == 0) {
            colors[cell - step] = colors[cell];
            queue[end++] = cell - step;
          }
        }
      }
      start = limit;
    }
    for (int vertex = 0; vertex < 8; vertex++) {
      int r = vertex >> 2, g = vertex >> 1 & 1, b = vertex & 1;
      int cell = 31 * (r * 1024 + g * 32 + b);
      int rgb = 255 * (r * 65536 + g * 256 + b);
      if ((model.getRGB(colors[cell] - 1) & 0xffffff) != rgb) primaries = false;
    }
  }

  private static int dither(int value, int x, int y) {
    int rank = 0;
    for (int bit = 0; bit < 3; bit++) {
      rank = (rank << 2) | (((x ^ y) >> bit & 1) << 1) | (y >> bit & 1);
    }
    return Math.min(255, Math.max(0, value + rank * 40 / 64 - 20));
  }

  int index(int rgb, int x, int y) {
    int red = rgb >>> 16 & 255, green = rgb >>> 8 & 255, blue = rgb & 255;
    if (!primaries || red % 255 != 0 || green % 255 != 0 || blue % 255 != 0) {
      red = dither(red, x, y);
      green = dither(green, ~x, y);
      blue = dither(blue, x, ~y);
    }
    return colors[(red >> 3) * 1024 + (green >> 3) * 32 + (blue >> 3)] - 1;
  }
}
