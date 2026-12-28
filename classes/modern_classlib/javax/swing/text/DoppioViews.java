package javax.swing.text;

import java.awt.Color;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.font.TextAttribute;
import java.awt.font.TextLayout;
import java.text.AttributedString;
import javax.swing.JPasswordField;

/** Share selection, line fragmentation and tab expansion across the SDK views. */
final class DoppioViews {
  private DoppioViews() {}

  // Prefer the closest override. A pre-9 subclass that overrides only the
  // integer form must continue to see calls from the SDK's paint loop.
  private static boolean fractional(View view, String name) {
    for (Class<?> type = view.getClass(); type != PlainView.class && type != WrappedPlainView.class &&
        type != PasswordView.class; type = type.getSuperclass()) {
      boolean old = false;
      for (java.lang.reflect.Method method : type.getDeclaredMethods()) {
        if (!method.getName().equals(name)) continue;
        Class<?>[] args = method.getParameterTypes();
        int at = name.equals("drawLine") ? view instanceof WrappedPlainView ? 2 : 1 : 0;
        if (args.length != (at > 0 ? at + 3 : name.equals("drawEchoCharacter") ? 4 : 5)) continue;
        if (args[at] == Graphics2D.class && args[at + 1] == float.class) return true;
        if (args[at] == Graphics.class && args[at + 1] == int.class) old = true;
      }
      if (old) return false;
    }
    return true;
  }

  @SuppressWarnings("deprecation")
  static void paintLine(PlainView view, int line, Graphics g, int x, int y) {
    if (g instanceof Graphics2D && fractional(view, "drawLine"))
      view.drawLine(line, (Graphics2D)g, (float)x, (float)y);
    else view.drawLine(line, g, x, y);
  }

  @SuppressWarnings("deprecation")
  static void paintLine(WrappedPlainView view, int from, int to, Graphics g, int x, int y) {
    if (g instanceof Graphics2D && fractional(view, "drawLine"))
      view.drawLine(from, to, (Graphics2D)g, (float)x, (float)y);
    else view.drawLine(from, to, g, x, y);
  }

  static void drawLine(PlainView view, int line, Graphics2D g, float x, float y) {
    Element row = view.getElement().getElement(line);
    try {
      paint(view, row, row.getStartOffset(), Math.min(row.getEndOffset(), view.getDocument().getLength()),
          g, x + (line == 0 ? view.firstLineOffset : 0), y, view.sel0, view.sel1, view.selected, view.unselected);
    } catch (BadLocationException outside) {
      throw new StateInvariantError("Invalid line: " + line);
    }
  }

  static void drawLine(WrappedPlainView view, int from, int to, Graphics2D g, float x, float y) {
    Element root = view.getElement();
    try {
      paint(view, root.getElement(root.getElementIndex(from)), from, to, g, x, y,
          view.sel0, view.sel1, view.selected, view.unselected);
    } catch (BadLocationException outside) {
      throw new StateInvariantError("Invalid range: " + from + "-" + to);
    }
  }

  private static float paint(View view, Element row, int from, int to, Graphics2D g, float x, float y,
                             int first, int last, Color selected, Color normal) throws BadLocationException {
    if (!row.isLeaf()) {
      int end = row.getElementIndex(to);
      for (int i = row.getElementIndex(from); i <= end; i++) {
        Element part = row.getElement(i);
        x = paint(view, part, Math.max(from, part.getStartOffset()), Math.min(to, part.getEndOffset()),
            g, x, y, first, last, selected, normal);
      }
      return x;
    }
    AttributeSet style = row.getAttributes();
    if (style != null && style.isDefined(StyleConstants.ComposedTextAttribute)) {
      g.setColor(normal);
      if (to <= from) return x;
      AttributedString text = (AttributedString)style.getAttribute(StyleConstants.ComposedTextAttribute);
      text.addAttribute(TextAttribute.FONT, g.getFont());
      int base = row.getStartOffset();
      TextLayout layout = new TextLayout(text.getIterator(null, from - base, to - base), g.getFontRenderContext());
      layout.draw(g, x, y);
      return x + layout.getAdvance();
    }
    if (first == last || selected == normal || last <= from || first >= to)
      return run(view, g, x, y, from, to, false);
    if (from < first) x = run(view, g, x, y, from, first, false);
    x = run(view, g, x, y, Math.max(from, first), Math.min(last, to), true);
    return last < to ? run(view, g, x, y, last, to, false) : x;
  }

  @SuppressWarnings("deprecation")
  private static float run(View view, Graphics2D g, float x, float y, int from, int to, boolean selected)
      throws BadLocationException {
    boolean fp = fractional(view, selected ? "drawSelectedText" : "drawUnselectedText");
    if (view instanceof PlainView) {
      PlainView plain = (PlainView)view;
      if (fp) return selected ? plain.drawSelectedText(g, x, y, from, to) : plain.drawUnselectedText(g, x, y, from, to);
      return selected ? plain.drawSelectedText((Graphics)g, (int)x, (int)y, from, to)
                      : plain.drawUnselectedText((Graphics)g, (int)x, (int)y, from, to);
    }
    WrappedPlainView wrapped = (WrappedPlainView)view;
    if (fp) return selected ? wrapped.drawSelectedText(g, x, y, from, to) : wrapped.drawUnselectedText(g, x, y, from, to);
    return selected ? wrapped.drawSelectedText((Graphics)g, (int)x, (int)y, from, to)
                    : wrapped.drawUnselectedText((Graphics)g, (int)x, (int)y, from, to);
  }

  static float text(View view, Graphics2D g, float x, float y, int from, int to, boolean selected)
      throws BadLocationException {
    if (view instanceof PlainView) {
      PlainView plain = (PlainView)view;
      g.setColor(selected ? plain.selected : plain.unselected);
    } else {
      WrappedPlainView wrapped = (WrappedPlainView)view;
      g.setColor(selected ? wrapped.selected : wrapped.unselected);
    }
    Segment buffer = new Segment();
    view.getDocument().getText(from, to - from, buffer);
    return DoppioLayout.drawTabbedText(buffer, x, y, g, (TabExpander)view, from);
  }

  static float drawEchoCharacter(PasswordView view, Graphics2D g, float x, float y, char ch) {
    g.drawString(String.valueOf(ch), x, y);
    return x + g.getFontMetrics().charWidth(ch);
  }

  @SuppressWarnings("deprecation")
  static float password(PasswordView view, Graphics2D g, float x, float y, int from, int to, boolean selected)
      throws BadLocationException {
    if (!(view.getContainer() instanceof JPasswordField)) return x;
    JPasswordField field = (JPasswordField)view.getContainer();
    if (!field.echoCharIsSet()) return text(view, g, x, y, from, to, selected);
    g.setColor(selected ? view.selected : field.isEnabled() ? field.getForeground() : field.getDisabledTextColor());
    boolean fp = fractional(view, "drawEchoCharacter");
    char echo = field.getEchoChar();
    for (int i = from; i < to; i++) {
      x = fp ? view.drawEchoCharacter(g, x, y, echo)
             : view.drawEchoCharacter((Graphics)g, (int)x, (int)y, echo);
    }
    return x;
  }
}
