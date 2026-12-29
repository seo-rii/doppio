package java.awt;

import java.awt.image.BufferedImage;
import java.util.Locale;
import sun.font.DoppioFontManager;

/**
 * Keep display discovery out of headless initialization. The optional
 * platform provider is only needed for rendering images.
 */
final class DoppioHeadless extends GraphicsEnvironment {
  private GraphicsEnvironment renderer;

  private synchronized GraphicsEnvironment rendering() {
    if (renderer == null) {
      String name = System.getProperty("java.awt.graphicsenv");
      try {
        renderer = Class.forName(name, true, ClassLoader.getSystemClassLoader())
            .asSubclass(GraphicsEnvironment.class).getConstructor().newInstance();
      } catch (ReflectiveOperationException absent) {
        throw new AWTError("Could not initialize graphics environment: " + name);
      }
    }
    return renderer;
  }

  public GraphicsDevice[] getScreenDevices() { throw new HeadlessException(); }
  public GraphicsDevice getDefaultScreenDevice() { throw new HeadlessException(); }
  public Graphics2D createGraphics(BufferedImage image) { return rendering().createGraphics(image); }
  public Font[] getAllFonts() { return DoppioFontManager.INSTANCE.fonts(); }
  public String[] getAvailableFontFamilyNames() { return getAvailableFontFamilyNames(Locale.getDefault()); }
  public String[] getAvailableFontFamilyNames(Locale locale) { return DoppioFontManager.INSTANCE.families(locale); }
}
