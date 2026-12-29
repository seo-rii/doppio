package java.awt;

import java.awt.image.BufferedImage;
import java.util.Locale;
import sun.font.DoppioFontManager;

/** CPU-only font and image services. No display provider is loaded. */
final class DoppioHeadless extends GraphicsEnvironment {
  public GraphicsDevice[] getScreenDevices() { throw new HeadlessException(); }
  public GraphicsDevice getDefaultScreenDevice() { throw new HeadlessException(); }
  public Graphics2D createGraphics(BufferedImage image) { return new DoppioImageGraphics(image); }
  public Font[] getAllFonts() { return DoppioFontManager.INSTANCE.fonts(); }
  public String[] getAvailableFontFamilyNames() { return getAvailableFontFamilyNames(Locale.getDefault()); }
  public String[] getAvailableFontFamilyNames(Locale locale) { return DoppioFontManager.INSTANCE.families(locale); }
}
