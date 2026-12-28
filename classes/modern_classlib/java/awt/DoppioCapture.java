package java.awt;

import java.awt.geom.AffineTransform;
import java.awt.image.BaseMultiResolutionImage;
import java.awt.image.BufferedImage;
import java.awt.image.MultiResolutionImage;

final class DoppioCapture {
  private DoppioCapture() {}

  static MultiResolutionImage createMultiResolutionScreenCapture(Robot robot, Rectangle bounds) {
    if (bounds.width <= 0 || bounds.height <= 0)
      throw new IllegalArgumentException("Rectangle width and height must be > 0");
    GraphicsEnvironment environment = GraphicsEnvironment.getLocalGraphicsEnvironment();
    GraphicsConfiguration display = environment.getDefaultScreenDevice().getDefaultConfiguration();
    for (GraphicsDevice device : environment.getScreenDevices()) {
      GraphicsConfiguration candidate = device.getDefaultConfiguration();
      if (candidate.getBounds().contains(bounds.getLocation())) {
        display = candidate;
        break;
      }
    }
    AffineTransform scale = display.getDefaultTransform();
    if (scale.getScaleX() == 1 && scale.getScaleY() == 1)
      return new BaseMultiResolutionImage(robot.createScreenCapture(bounds));
    Rectangle pixels = scale.createTransformedShape(bounds).getBounds();
    BufferedImage full = robot.createScreenCapture(pixels);
    BufferedImage base = new BufferedImage(bounds.width, bounds.height, BufferedImage.TYPE_INT_RGB);
    Graphics2D graphics = base.createGraphics();
    try {
      graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
      graphics.drawImage(full, 0, 0, bounds.width, bounds.height, null);
    } finally {
      graphics.dispose();
    }
    return new BaseMultiResolutionImage(base, full);
  }
}
