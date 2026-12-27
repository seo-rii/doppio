package classes.modern_test;

import java.awt.Graphics;
import java.awt.Image;
import java.awt.image.*;
import java.util.ArrayList;
import java.util.List;

public final class ResolutionImages {
  static void check(boolean ok, String message) {
    if (!ok) throw new AssertionError(message);
  }

  // A custom Image is independent of native raster libraries. Its producer
  // and metadata let us test forwarding to a nonzero base variant.
  static final class Layer extends Image implements ImageProducer {
    final int w, h;
    final List<ImageConsumer> consumers = new ArrayList<>();
    Layer(int width, int height) { w = width; h = height; }
    public int getWidth(ImageObserver observer) { return w; }
    public int getHeight(ImageObserver observer) { return h; }
    public ImageProducer getSource() { return this; }
    public Graphics getGraphics() { throw new AssertionError("graphics delegation"); }
    public Object getProperty(String name, ImageObserver observer) { return name.equals("layer") ? this : UndefinedProperty; }
    public void addConsumer(ImageConsumer consumer) { consumers.add(consumer); }
    public void removeConsumer(ImageConsumer consumer) { consumers.remove(consumer); }
    public boolean isConsumer(ImageConsumer consumer) { return consumers.contains(consumer); }
    public void startProduction(ImageConsumer consumer) {
      addConsumer(consumer);
      consumer.setDimensions(w,h);
      consumer.imageComplete(ImageConsumer.STATICIMAGEDONE);
    }
    public void requestTopDownLeftRightResend(ImageConsumer consumer) { startProduction(consumer); }
  }

  public static void main(String[] args) {
    BufferedImage small = new BufferedImage(4,4,BufferedImage.TYPE_INT_RGB);
    BufferedImage large = new BufferedImage(8,8,BufferedImage.TYPE_INT_ARGB);
    MultiResolutionImage pixels = new BaseMultiResolutionImage(small, large);
    large.setRGB(2,3,0x7f123456);
    check(((BufferedImage)pixels.getResolutionVariant(4,5)).getRGB(2,3)==0x7f123456, "live pixels");
    check(small.getRGB(2,3)==0xff000000, "independent variants");
    Image a = new Layer(16,20), b = new Layer(32,36), c = new Layer(64,64);
    Image[] variants = {a,b,c};
    BaseMultiResolutionImage image = new BaseMultiResolutionImage(1, variants);
    variants[1] = null;
    check(image.getWidth(null)==32 && image.getHeight(null)==36, "base");
    check(image.getSource()==b && image.getProperty("layer",null)==b, "delegation");
    check(image.getResolutionVariants().equals(List.of(a,b,c)), "source array copied");
    check(image.getResolutionVariant(16,20)==a, "exact fit");
    check(image.getResolutionVariant(16.1,1)==b && image.getResolutionVariant(4,20.1)==b, "fractional");
    check(image.getResolutionVariant(2,40)==c && image.getResolutionVariant(100,100)==c, "fallback");
    MultiResolutionImage reordered = new BaseMultiResolutionImage(b,c,a);
    check(reordered.getResolutionVariant(2,2)==b && reordered.getResolutionVariant(100,100)==a, "input order");
    try { image.getResolutionVariants().set(0,b); throw new AssertionError("writable"); }
    catch (UnsupportedOperationException expected) {}
    try { image.getGraphics(); throw new AssertionError("graphics"); }
    catch (UnsupportedOperationException expected) {}
    try { new BaseMultiResolutionImage(); throw new AssertionError("empty"); }
    catch (IllegalArgumentException expected) {}
    try { new BaseMultiResolutionImage((Image[])null); throw new AssertionError("null array"); }
    catch (IllegalArgumentException expected) {}
    try { new BaseMultiResolutionImage(1, a); throw new AssertionError("index"); }
    catch (IndexOutOfBoundsException expected) {}
    try { new BaseMultiResolutionImage(a,null); throw new AssertionError("null variant"); }
    catch (NullPointerException expected) {}
    for (double invalid : new double[]{0, -1, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY}) {
      try { image.getResolutionVariant(invalid,1); throw new AssertionError("width"); }
      catch (IllegalArgumentException expected) {}
      try { image.getResolutionVariant(1,invalid); throw new AssertionError("height"); }
      catch (IllegalArgumentException expected) {}
    }
    System.out.println("IMAGES|pixels|variants|identity|order|validation");
  }
}
