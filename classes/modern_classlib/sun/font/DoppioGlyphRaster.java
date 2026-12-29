package sun.font;

import java.awt.Font;
import java.awt.font.FontRenderContext;
import java.awt.font.GlyphVector;
import java.awt.geom.AffineTransform;
import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Map;
import java.util.WeakHashMap;

/** Glyph coverage from the headless VM rasterizer, in device pixels. */
public final class DoppioGlyphRaster {
  private static native byte[] render(byte[] font, int[] request);

  public static final class Mask {
    public final int left, top, width, height;
    public final boolean monochrome, horizontal, vertical;
    final float advanceX, advanceY;
    public final byte[] samples;

    Mask(int[] result, byte[] samples, int[] strike) {
      this.left = result[0];
      this.top = result[1];
      monochrome = result[4] == 1;
      horizontal = result[4] == 5;
      vertical = result[4] == 6;
      this.width = horizontal ? result[2] / 3 : result[2];
      this.height = vertical ? result[3] / 3 : result[3];
      if (strike[4] != 0) {
        float width = result[5] / 65536f;
        this.advanceX = width * (strike[5] / 65536f);
        this.advanceY = -width * (strike[7] / 65536f);
      } else {
        this.advanceX = result[5] / 64f;
        this.advanceY = -result[6] / 64f;
      }
      this.samples = samples;
    }
  }

  private static final Map<TrueTypeFont, byte[]> sources = new WeakHashMap<>();

  private static synchronized byte[] source(TrueTypeFont face) {
    byte[] data = sources.get(face);
    if (data == null) {
      if (face.fileSize <= 0 || face.fileSize > 16 * 1024 * 1024) return null;
      ByteBuffer contents = face.readBlock(0, face.fileSize);
      if (contents == null || contents.remaining() != face.fileSize) return null;
      data = new byte[face.fileSize];
      contents.get(data);
      sources.put(face, data);
    }
    return data;
  }

  private final Map<Integer, Mask> cache = new HashMap<>();
  private final TrueTypeFont face;
  private final int[] parameters;
  private int cachedBytes;
  private boolean unavailable;

  DoppioGlyphRaster(TrueTypeFont font, FontStrikeDesc desc) {
    face = font;
    AffineTransform tx = desc.glyphTx;
    double x = tx.getShearX(), y = tx.getScaleY();
    double em = Math.max(1, Math.sqrt(x * x + y * y));
    int mode;
    switch (desc.aaHint) {
      case 1: mode = 2; break; // monochrome
      case 4: mode = 3; break; // horizontal LCD
      case 6: mode = 4; break; // vertical LCD
      default: mode = 0;       // gray
    }
    parameters = new int[]{
        face.fontIndex, 0, (int)(64 * em), mode, desc.fmHint == 2 ? 1 : 0,
        fixed(tx.getScaleX() / em), fixed(-tx.getShearX() / em),
        fixed(-tx.getShearY() / em), fixed(tx.getScaleY() / em),
        DoppioFontManager.syntheticItalic(face, desc.style) ? 1 : 0,
        (desc.style & Font.BOLD) != 0 && (face.getStyle() & Font.BOLD) == 0 ? 1 : 0
    };
  }

  private static int fixed(double value) {
    return (int)((float)value * 65536);
  }

  synchronized Mask mask(int glyph) {
    if (glyph == 0xfffe || glyph == 0xffff) return new Mask(new int[7], new byte[0], parameters);
    if (unavailable) return null;
    Mask image = cache.get(glyph);
    if (image != null) return image;
    byte[] font = source(face);
    int[] request = parameters.clone();
    request[1] = glyph;
    byte[] bytes = font == null ? null : render(font, request);
    if (bytes == null) {
      unavailable = true;
      return null;
    }
    image = new Mask(request, bytes, parameters);
    if (cachedBytes + bytes.length <= 1024 * 1024 && cache.size() < 2048) {
      cache.put(glyph, image);
      cachedBytes += bytes.length;
    }
    return image;
  }

  public static Mask[] masks(GlyphVector vector, FontRenderContext context) {
    if (!(vector instanceof StandardGlyphVector)) return null;
    Font font = vector.getFont();
    Font2D face = FontAccess.getFontAccess().getFont2D(font);
    FontStrike strike = face.getStrike(font, context);
    if (!(strike instanceof DoppioStrike)) return null;
    DoppioGlyphRaster raster = ((DoppioStrike)strike).raster();
    Mask[] images = new Mask[vector.getNumGlyphs()];
    for (int i = 0; i < images.length; i++) {
      AffineTransform local = vector.getGlyphTransform(i);
      DoppioGlyphRaster current = raster;
      if (local != null) {
        AffineTransform effect = new AffineTransform(local);
        effect.concatenate(font.getTransform());
        FontStrike altered = face.getStrike(font.deriveFont(effect), context);
        if (!(altered instanceof DoppioStrike)) return null;
        current = ((DoppioStrike)altered).raster();
      }
      images[i] = current.mask(vector.getGlyphCode(i));
      if (images[i] == null) return null;
    }
    return images;
  }
}
