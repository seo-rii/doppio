package classes.modern_test;

import java.awt.*;
import java.awt.font.*;
import java.awt.geom.*;
import java.awt.image.*;
import java.awt.image.renderable.RenderableImage;
import java.text.AttributedCharacterIterator;
import java.util.Map;
import javax.swing.*;
import javax.swing.plaf.basic.BasicGraphicsUtils;
import javax.swing.plaf.synth.*;
import javax.swing.text.*;

@SuppressWarnings("deprecation")
public class DesktopPainting {
  static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  // Fractional advances deliberately differ from the integer FontMetrics API.
  static class Face extends Font {
    Face() { super("Dialog", Font.PLAIN, 12); }
    public Rectangle2D getStringBounds(String text, FontRenderContext context) {
      return new Rectangle2D.Float(0, 0, text.length() * 4.5f, 8);
    }
    public Rectangle2D getStringBounds(char[] chars, int start, int end, FontRenderContext context) {
      return new Rectangle2D.Float(0, 0, (end - start) * 4.5f, 8);
    }
  }

  static class Metrics extends FontMetrics {
    Metrics() { super(new Face()); }
    public int charWidth(char ch) { return 4; }
    public int stringWidth(String text) { return text.length() * 4; }
    public int charsWidth(char[] chars, int offset, int length) { return length * 4; }
    public int getHeight() { return 9; }
    public int getAscent() { return 7; }
    public int getDescent() { return 2; }
    public FontRenderContext getFontRenderContext() { return new FontRenderContext(null, false, true); }
  }

  // Record logical paint operations without opening a display or requiring a
  // platform font. Unexpected calls fail so drawing cannot disappear silently.
  static class Surface extends Graphics2D {
    final Metrics metrics = new Metrics();
    String log = "";
    public void drawString(String text, float x, float y) { log += text + "@" + x + "," + y + "/"; }
    public void drawString(String text, int x, int y) { log += text + "#" + x + "," + y + "/"; }
    public void fillRect(int x, int y, int w, int h) { log += x + ":" + y + ":" + w + ":" + h + "/"; }
    public FontMetrics getFontMetrics(Font f) { return metrics; }
    public Font getFont() { return metrics.getFont(); }
    public void setFont(Font f) {}
    public FontRenderContext getFontRenderContext() { return metrics.getFontRenderContext(); }
    public void setColor(Color color) {}
    public Color getColor() { return Color.BLACK; }
    public Object getRenderingHint(RenderingHints.Key key) { return null; }
    public RenderingHints getRenderingHints() { return new RenderingHints(null); }
    public void setRenderingHint(RenderingHints.Key key, Object value) {}
    public Rectangle getClipBounds() { return new Rectangle(0, 0, 100, 100); }
    public Shape getClip() { return getClipBounds(); }
    public void dispose() {}
    public void drawString(AttributedCharacterIterator t, int x, int y) { throw new AssertionError(); }
    public void drawString(AttributedCharacterIterator t, float x, float y) { throw new AssertionError(); }
    public void drawGlyphVector(GlyphVector v, float x, float y) { throw new AssertionError(); }
    public void draw(Shape s) { throw new AssertionError(); }
    public void fill(Shape s) { throw new AssertionError(); }
    public boolean hit(Rectangle r, Shape s, boolean stroke) { throw new AssertionError(); }
    public GraphicsConfiguration getDeviceConfiguration() { throw new AssertionError(); }
    public boolean drawImage(Image i, AffineTransform t, ImageObserver o) { throw new AssertionError(); }
    public void drawImage(BufferedImage i, BufferedImageOp o, int x, int y) { throw new AssertionError(); }
    public void drawRenderedImage(RenderedImage i, AffineTransform t) { throw new AssertionError(); }
    public void drawRenderableImage(RenderableImage i, AffineTransform t) { throw new AssertionError(); }
    public void setComposite(Composite c) { throw new AssertionError(); }
    public void setPaint(Paint p) { throw new AssertionError(); }
    public void setStroke(Stroke s) { throw new AssertionError(); }
    public void setRenderingHints(Map<?,?> hints) { throw new AssertionError(); }
    public void addRenderingHints(Map<?,?> hints) { throw new AssertionError(); }
    public void translate(int x, int y) { throw new AssertionError(); }
    public void translate(double x, double y) { throw new AssertionError(); }
    public void rotate(double a) { throw new AssertionError(); }
    public void rotate(double a, double x, double y) { throw new AssertionError(); }
    public void scale(double x, double y) { throw new AssertionError(); }
    public void shear(double x, double y) { throw new AssertionError(); }
    public void transform(AffineTransform t) { throw new AssertionError(); }
    public void setTransform(AffineTransform t) { throw new AssertionError(); }
    public AffineTransform getTransform() { throw new AssertionError(); }
    public Paint getPaint() { throw new AssertionError(); }
    public Composite getComposite() { throw new AssertionError(); }
    public void setBackground(Color c) { throw new AssertionError(); }
    public Color getBackground() { throw new AssertionError(); }
    public Stroke getStroke() { throw new AssertionError(); }
    public void clip(Shape s) { throw new AssertionError(); }
    public Graphics create() { throw new AssertionError(); }
    public void setPaintMode() { throw new AssertionError(); }
    public void setXORMode(Color c) { throw new AssertionError(); }
    public void clipRect(int a, int b, int c, int d) { throw new AssertionError(); }
    public void setClip(int a, int b, int c, int d) { throw new AssertionError(); }
    public void setClip(Shape s) { throw new AssertionError(); }
    public void copyArea(int a, int b, int c, int d, int e, int f) { throw new AssertionError(); }
    public void drawLine(int a, int b, int c, int d) { throw new AssertionError(); }
    public void clearRect(int a, int b, int c, int d) { throw new AssertionError(); }
    public void drawRoundRect(int a, int b, int c, int d, int e, int f) { throw new AssertionError(); }
    public void fillRoundRect(int a, int b, int c, int d, int e, int f) { throw new AssertionError(); }
    public void drawOval(int a, int b, int c, int d) { throw new AssertionError(); }
    public void fillOval(int a, int b, int c, int d) { throw new AssertionError(); }
    public void drawArc(int a, int b, int c, int d, int e, int f) { throw new AssertionError(); }
    public void fillArc(int a, int b, int c, int d, int e, int f) { throw new AssertionError(); }
    public void drawPolyline(int[] x, int[] y, int n) { throw new AssertionError(); }
    public void drawPolygon(int[] x, int[] y, int n) { throw new AssertionError(); }
    public void fillPolygon(int[] x, int[] y, int n) { throw new AssertionError(); }
    public boolean drawImage(Image i, int x, int y, ImageObserver o) { throw new AssertionError(); }
    public boolean drawImage(Image i, int a, int b, int c, int d, ImageObserver o) { throw new AssertionError(); }
    public boolean drawImage(Image i, int a, int b, Color c, ImageObserver o) { throw new AssertionError(); }
    public boolean drawImage(Image i, int a, int b, int c, int d, Color bg, ImageObserver o) { throw new AssertionError(); }
    public boolean drawImage(Image i, int a, int b, int c, int d, int e, int f, int g, int h, ImageObserver o) {
      throw new AssertionError();
    }
    public boolean drawImage(Image i, int a, int b, int c, int d, int e, int f, int g, int h, Color bg, ImageObserver o) {
      throw new AssertionError();
    }
  }

  static class Glyph implements SynthIcon {
    int area;
    public int getIconWidth(SynthContext context) { return 7; }
    public int getIconHeight(SynthContext context) { return 9; }
    public int getIconWidth() { throw new AssertionError(); }
    public int getIconHeight() { throw new AssertionError(); }
    public void paintIcon(SynthContext context, Graphics g, int x, int y, int w, int h) {
      check(x == 1 && y == 2);
      area = w * h;
    }
  }

  static void graphics(Surface g) {
    check(BasicGraphicsUtils.getStringWidth(null, g.metrics, "abc") == 13.5f);
    check(BasicGraphicsUtils.getStringWidth(null, null, null) == 0);
    check(BasicGraphicsUtils.getClippedString(null, g.metrics, "example", 20).equals("ex..."));
    BasicGraphicsUtils.drawString(null, g, "a", 1.25f, 2.5f);
    BasicGraphicsUtils.drawStringUnderlineCharAt(null, g, "abc", 1, 9.5f, 2.75f);
    JComponent label = new JComponent() {};
    label.putClientProperty(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
    BasicGraphicsUtils.drawString(label, g, "z", 0.25f, 1.5f);
    check(g.log.equals("a#1,2/abc#9,2/13:3:4:1/z@0.25,1.5/"));
    Glyph glyph = new Glyph();
    check(SynthGraphicsUtils.getIconWidth(null, null) == 0 && SynthGraphicsUtils.getIconHeight(null, null) == 0);
    check(SynthGraphicsUtils.getIconWidth(glyph, null) == 7 && SynthGraphicsUtils.getIconHeight(glyph, null) == 9);
    SynthGraphicsUtils.paintIcon(glyph, null, g, 1, 2, 4, 6);
    check(glyph.area == 24);
    SynthGraphicsUtils.paintIcon(null, null, null, 0, 0, 0, 0);
    System.out.println("graphics|width|clip|draw|underline|synth");
  }

  static void tabbed(Surface g) {
    Segment text = new Segment("!ab\tcde\n?".toCharArray(), 1, 7);
    Metrics fm = g.metrics;
    TabExpander tabs = (x, index) -> {
      check(index == 22);
      return x + 3.25f;
    };
    check(Utilities.getTabbedTextWidth(text, fm, 0.5f, tabs, 20) == 24.75f);
    check(Utilities.getTabbedTextWidth(text, fm, 1.25f, null, 20) == 26);
    check(Utilities.drawTabbedText(text, 0.5f, 8.25f, g, tabs, 20) == 26.25f);
    check(g.log.equals("ab@0.5,8.25/cde@12.75,8.25/"));
    Segment words = new Segment("!ab cd ef!".toCharArray(), 1, 8);
    check(Utilities.getTabbedTextOffset(words, fm, 0.5f, 7.25f, tabs, 20, true) == 2);
    check(Utilities.getTabbedTextOffset(words, fm, 0.5f, 7.25f, tabs, 20, false) == 1);
    check(Utilities.getTabbedTextOffset(text, fm, 1.0f, 45f, tabs, 20, true) == 7);
    check(Utilities.getBreakLocation(words, fm, 0.5f, 19f, tabs, 20) == 3);
    System.out.println("tabs|advance|draw|round|break");
  }

  static class Editor extends JTextComponent {
    public void updateUI() {}
    public Rectangle modelToView(int pos) { return new Rectangle((pos % 3) * 4, (pos / 3) * 9, 4, 9); }
    public Rectangle2D modelToView2D(int pos) { return new Rectangle2D.Float((pos % 3) * 4.5f, (pos / 3) * 9.5f, 4, 9); }
  }

  static void navigation() throws Exception {
    Editor editor = new Editor();
    PlainDocument doc = new PlainDocument();
    doc.insertString(0, "ab\ncd\nef", null);
    editor.setDocument(doc);
    check(Utilities.getPositionAbove(editor, 4, 6.6f) == 1);
    check(Utilities.getPositionAbove(editor, 1, 2.0f) == -1);
    check(Utilities.getRowEnd(editor, 4) == 4 && Utilities.getPositionBelow(editor, 4, 6.9f) == 5);
    check(Utilities.getPositionBelow(editor, 7, 6.9f) == 8);
    check(Utilities.getPositionBelow(editor, 8, 2.25f) == 8);
    check(Utilities.getPositionBelow(editor, 1, 6.9f) == 5);
    System.out.println("navigation|above|below|edges");
  }

  static class Plain extends PlainView {
    int runs;
    Plain(Element root) { super(root); }
    protected float drawUnselectedText(Graphics2D g, float x, float y, int from, int to) throws BadLocationException {
      runs++;
      return super.drawUnselectedText(g, x, y, from, to);
    }
    void exercise(Surface g) throws Exception {
      drawLine(0, g, 1.5f, 7.0f);
      check(runs == 1);
      check(drawSelectedText(g, 0.5f, 2.0f, 1, 3) == 9.5f);
      try { drawUnselectedText(g, 0.5f, 2.0f, 0, 999); throw new AssertionError(); }
      catch (BadLocationException expected) {}
    }
  }

  static class Legacy extends PlainView {
    boolean called;
    Legacy(Element root) { super(root); }
    protected int drawUnselectedText(Graphics g, int x, int y, int from, int to) {
      check(x == 1 && y == 7 && from == 0 && to == 3);
      called = true;
      return x + 12;
    }
    void exercise(Surface g) {
      drawLine(0, g, 1.5f, 7.25f);
      check(called);
    }
  }

  static class Wrapped extends WrappedPlainView {
    Wrapped(Element root) { super(root); }
    void exercise(Surface g) throws Exception {
      drawLine(1, 3, g, 2.25f, 7.0f);
      check(drawSelectedText(g, 0.5f, 2.5f, 0, 2) == 9.5f);
    }
  }

  static class Field extends JPasswordField {
    public void updateUI() {}
    public void revalidate() {}
    public void repaint() {}
  }

  static class Secret extends PasswordView {
    Field field;
    Secret(Element root, Field owner) { super(root); field = owner; }
    public Container getContainer() { return field; }
    void exercise(Surface g) throws Exception {
      check(drawEchoCharacter(g, 0.25f, 0.75f, '*') == 4.25f);
      field.setEchoChar('$');
      check(drawUnselectedText(g, 0.5f, 3.0f, 0, 2) == 8.5f);
      check(drawSelectedText(g, 0.5f, 3.0f, 1, 2) == 4.5f);
      field.setEchoChar((char)0);
      check(drawUnselectedText(g, 0.5f, 4.0f, 0, 2) == 9.5f);
    }
  }

  static void views(Surface g) throws Exception {
    PlainDocument doc = new PlainDocument();
    doc.insertString(0, "abc", null);
    Element root = doc.getDefaultRootElement();
    new Legacy(root).exercise(g);
    new Plain(root).exercise(g);
    check(g.log.equals("abc@1.5,7.0/bc@0.5,2.0/"));
    g.log = "";
    new Wrapped(root).exercise(g);
    check(g.log.equals("bc@2.25,7.0/ab@0.5,2.5/"));
    g.log = "";
    new Secret(root, new Field()).exercise(g);
    check(g.log.equals("*@0.25,0.75/$@0.5,3.0/$@4.5,3.0/$@0.5,3.0/ab@0.5,4.0/"));
    System.out.println("views|plain|wrapped|echo");
  }

  public static void main(String[] args) throws Exception {
    graphics(new Surface());
    tabbed(new Surface());
    navigation();
    views(new Surface());
  }
}
