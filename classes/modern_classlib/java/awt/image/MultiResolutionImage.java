package java.awt.image;

import java.awt.Image;
import java.util.List;

public interface MultiResolutionImage {
  Image getResolutionVariant(double width, double height);
  List<Image> getResolutionVariants();
}
