package java.awt.image;

import java.awt.Graphics;
import java.awt.Image;

public abstract class AbstractMultiResolutionImage extends Image implements MultiResolutionImage {
  protected AbstractMultiResolutionImage() {}

  protected abstract Image getBaseImage();

  public int getWidth(ImageObserver observer) { return getBaseImage().getWidth(observer); }
  public int getHeight(ImageObserver observer) { return getBaseImage().getHeight(observer); }
  public ImageProducer getSource() { return getBaseImage().getSource(); }
  public Object getProperty(String name, ImageObserver observer) {
    return getBaseImage().getProperty(name, observer);
  }

  public Graphics getGraphics() {
    throw new UnsupportedOperationException("getGraphics() not supported on Multi-Resolution Images");
  }
}
