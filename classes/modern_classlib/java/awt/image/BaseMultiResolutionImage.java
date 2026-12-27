package java.awt.image;

import java.awt.Image;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Objects;

public class BaseMultiResolutionImage extends AbstractMultiResolutionImage {
  private final int baseImageIndex;
  private final Image[] resolutionVariants;

  public BaseMultiResolutionImage(Image... variants) { this(0, variants); }

  public BaseMultiResolutionImage(int index, Image... variants) {
    if (variants == null || variants.length == 0) {
      throw new IllegalArgumentException("Null or zero-length array is passed");
    }
    if (index < 0 || index >= variants.length) {
      throw new IndexOutOfBoundsException("Invalid base image index: " + index);
    }
    baseImageIndex = index;
    resolutionVariants = variants.clone();
    for (Image image : resolutionVariants) Objects.requireNonNull(image, "Resolution variant can't be null");
  }

  public Image getResolutionVariant(double width, double height) {
    if (width <= 0 || height <= 0 || !Double.isFinite(width) || !Double.isFinite(height)) {
      throw new IllegalArgumentException("Invalid resolution: " + width + " x " + height);
    }
    // The caller's order determines precedence, including the fallback.
    for (Image image : resolutionVariants) {
      if (width <= image.getWidth(null) && height <= image.getHeight(null)) return image;
    }
    return resolutionVariants[resolutionVariants.length - 1];
  }

  public List<Image> getResolutionVariants() {
    return Collections.unmodifiableList(Arrays.asList(resolutionVariants));
  }

  protected Image getBaseImage() { return resolutionVariants[baseImageIndex]; }
}
