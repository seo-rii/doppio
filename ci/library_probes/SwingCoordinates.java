package classes.modern_test;

import java.awt.Graphics;
import java.awt.Point;
import java.awt.Rectangle;
import java.awt.Shape;
import java.awt.geom.Point2D;
import java.awt.geom.Rectangle2D;
import java.lang.reflect.Field;
import java.util.Arrays;
import javax.swing.JComponent;
import javax.swing.plaf.ComponentUI;
import javax.swing.plaf.TextUI;
import javax.swing.plaf.basic.BasicTextUI;
import javax.swing.plaf.multi.MultiTextUI;
import javax.swing.text.BadLocationException;
import javax.swing.text.EditorKit;
import javax.swing.text.JTextComponent;
import javax.swing.text.Position.Bias;
import javax.swing.text.View;

@SuppressWarnings({"deprecation", "unchecked"})
public class SwingCoordinates {
  static void check(boolean condition) {
    if (!condition) throw new AssertionError();
  }

  static class Bare extends JComponent {
    Bare(ComponentUI value) { ui = value; }
  }

  // Offscreen. No desktop, system event queue or default look-and-feel is necessary.
  static class Editor extends JTextComponent {
    public void updateUI() {}
    public void revalidate() {}
    public void repaint() {}
    public void repaint(long delay, int x, int y, int w, int h) {}
    void use(TextUI delegate) { ui = delegate; }
  }

  static class Legacy extends TextUI {
    final Rectangle bounds = new Rectangle(1, 2, 3, 4);
    public Rectangle modelToView(JTextComponent c, int pos) { throw new AssertionError(); }
    public Rectangle modelToView(JTextComponent c, int pos, Bias bias) {
      check(pos == 14 && bias == Bias.Backward);
      return bounds;
    }
    public int viewToModel(JTextComponent c, Point p) { throw new AssertionError(); }
    public int viewToModel(JTextComponent c, Point p, Bias[] out) {
      check(p.x == -2 && p.y == 3);
      out[0] = Bias.Backward;
      return 18;
    }
    public String getToolTipText(JTextComponent c, Point p) { return p.x + "/" + p.y; }
    public void damageRange(JTextComponent c, int start, int end) {}
    public void damageRange(JTextComponent c, int start, int end, Bias a, Bias b) {}
    public int getNextVisualPositionFrom(JTextComponent c, int x, Bias a, int d, Bias[] b) { return -1; }
    public EditorKit getEditorKit(JTextComponent c) { return null; }
    public View getRootView(JTextComponent c) { return null; }
  }

  static class Precise extends Legacy {
    final int number;
    final Rectangle2D bounds;
    int forwards, reverses;
    Bias[] seen;
    Precise(int number) {
      this.number = number;
      bounds = new Rectangle2D.Double(0.75, number, 3.5, 4.125);
    }
    public Rectangle2D modelToView2D(JTextComponent c, int pos, Bias bias) {
      check(c instanceof Editor && pos == 15 && bias == Bias.Forward);
      forwards++;
      return bounds;
    }
    public int viewToModel2D(JTextComponent c, Point2D point, Bias[] bias) {
      check(c instanceof Editor && point == probe && bias.length == 1);
      seen = bias;
      bias[0] = number == 1 ? Bias.Forward : Bias.Backward;
      reverses++;
      return number;
    }
  }

  static class Several extends MultiTextUI {
    Several(TextUI a, TextUI b) { uis.add(a); uis.add(b); }
  }

  static final Point2D probe = new Point2D.Double(-2.875, 3.75);

  static class Shapes extends View {
    Shapes() { super(null); }
    int sizes;
    public void setSize(float w, float h) { check(w == 31 && h == 17); sizes++; }
    public float getPreferredSpan(int axis) { return 1; }
    public void paint(Graphics g, Shape allocation) { throw new AssertionError(); }
    public Shape modelToView(int pos, Shape area, Bias bias) throws BadLocationException {
      check(bias == Bias.Backward);
      if (pos < 0) throw new BadLocationException("test", pos);
      if (pos == 0) return null;
      return new Rectangle2D.Float(0.75f, 2.25f, 1.5f, 4.125f);
    }
    public int viewToModel(float x, float y, Shape area, Bias[] bias) {
      check(x == -2.875f && y == 3.75f);
      bias[0] = Bias.Backward;
      return 31;
    }
  }

  static class Basic extends BasicTextUI {
    Rectangle area = new Rectangle(8, 12, 31, 17);
    protected String getPropertyPrefix() { return "test"; }
    protected Rectangle getVisibleEditorRect() { return area; }
    void attach(Editor editor, View view) throws Exception {
      Field field = BasicTextUI.class.getDeclaredField("editor");
      field.setAccessible(true);
      field.set(this, editor);
      setView(view);
    }
  }

  public static void main(String[] args) throws Exception {
    Editor editor = new Editor();
    Legacy legacy = new Legacy();
    check(new Bare(legacy).getUI() == legacy);
    editor.use(legacy);
    check(((JComponent)editor).getUI() == legacy);
    Bias[] bias = new Bias[1];
    check(legacy.modelToView2D(editor,14,Bias.Backward) == legacy.bounds);
    check(legacy.viewToModel2D(editor,probe,bias) == 18 && bias[0] == Bias.Backward);
    check("-2/3".equals(legacy.getToolTipText2D(editor,probe)));
    check("-2147483648/0".equals(legacy.getToolTipText2D(editor,
        new Point2D.Double(Double.NEGATIVE_INFINITY,Double.NaN))));
    System.out.println("legacy|point|tooltip|truncation|identity");

    Precise a = new Precise(1), b = new Precise(2);
    editor.use(a);
    check(editor.modelToView2D(15) == a.bounds);
    check(editor.viewToModel2D(probe) == 1);
    Bias[] previous = a.seen;
    check(editor.viewToModel2D(probe) == 1 && a.seen != previous);
    editor.use(new Several(a,b));
    check(editor.modelToView2D(15) == a.bounds);
    check(editor.viewToModel2D(probe) == 1);
    check(a.seen == b.seen && b.seen[0] == Bias.Backward);
    check(a.forwards == 2 && b.forwards == 1 && a.reverses == 3 && b.reverses == 1);
    System.out.println("dispatch|bias|delegates|primary");

    Basic basic = new Basic();
    Shapes shapes = new Shapes();
    basic.attach(editor,shapes);
    Rectangle2D result = basic.modelToView2D(editor,1,Bias.Backward);
    check(result.getX() == 0.75 && result.getY() == 2.25 && result.getWidth() == 1.5 && result.getHeight() == 4.125);
    check(basic.modelToView2D(editor,0,Bias.Backward) == null);
    try { basic.modelToView2D(editor,-7,Bias.Backward); throw new AssertionError(); }
    catch (BadLocationException expected) { check(expected.offsetRequested() == -7); }
    bias[0] = null;
    check(basic.viewToModel2D(editor,probe,bias) == 31 && bias[0] == Bias.Backward);
    basic.area = null;
    check(basic.modelToView2D(editor,1,Bias.Backward) == null);
    check(basic.viewToModel2D(editor,probe,bias) == -1 && shapes.sizes == 4);
    System.out.println("basic|fractional|allocation|null|exception");

    for (Class<?> type : new Class<?>[]{TextUI.class, BasicTextUI.class, MultiTextUI.class}) {
      check(Arrays.equals(type.getDeclaredMethod("modelToView2D", JTextComponent.class, int.class, Bias.class)
          .getExceptionTypes(), new Class<?>[]{BadLocationException.class}));
    }
    check(Arrays.equals(JTextComponent.class.getDeclaredMethod("modelToView2D", int.class)
        .getExceptionTypes(), new Class<?>[]{BadLocationException.class}));
    System.out.println("metadata|declared|exceptions");
  }
}
