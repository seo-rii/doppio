package javax.swing;

import java.awt.*;
import java.awt.font.*;
import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import javax.swing.plaf.synth.SynthContext;
import javax.swing.plaf.synth.SynthIcon;
import java.util.Objects;
import java.util.Vector;
import javax.accessibility.AccessibleAction;
import javax.accessibility.AccessibleContext;
import javax.swing.event.ChangeEvent;

/** Operations that must share the model's existing event delivery. */
public final class DoppioSwing {
  private DoppioSwing() {}

  static void addAll(AbstractListModel<?> model, Collection<?> values, Vector<Object> items) {
    if (values.isEmpty()) return;
    int from = model.getSize();
    items.addAll(values);
    model.fireIntervalAdded(model, from, model.getSize() - 1);
  }

  static void addAll(AbstractListModel<?> model, int index, Collection<?> values, Vector<Object> items) {
    if (index < 0 || index > model.getSize())
      throw new ArrayIndexOutOfBoundsException("Index out of range: " + index);
    if (values.isEmpty()) return;
    items.addAll(index, values);
    model.fireIntervalAdded(model, index, index + values.size() - 1);
  }

  @SuppressWarnings("deprecation")
  static boolean shouldYieldFocus(InputVerifier verifier, JComponent source, JComponent target) {
    return verifier.shouldYieldFocus(source) && verifier.verifyTarget(target);
  }

  static AccessibleAction listAction(AccessibleAction child, AccessibleContext renderer) {
    if (renderer == null) return null;
    AccessibleAction action = renderer.getAccessibleAction();
    return action == null ? child : action;
  }

  static boolean select(JList<?> list, int index, int action) {
    if (action != 0) return false;
    list.setSelectedIndex(index);
    return true;
  }

  static String describeSelection(int action) {
    return action == 0 ? UIManager.getString("AbstractButton.clickText") : null;
  }

  static int watch(JSlider slider, javax.swing.event.ChangeListener listener) {
    int value = slider.getModel().getValue();
    slider.addChangeListener(listener);
    return value;
  }

  static int changed(AccessibleContext context, ChangeEvent event, JSlider slider, int previous) {
    Objects.requireNonNull(event);
    int current = slider.getModel().getValue();
    context.firePropertyChange(AccessibleContext.ACCESSIBLE_VALUE_PROPERTY, previous, current);
    return current;
  }

  static void setValue(JSlider slider, int value) {
    BoundedRangeModel model = slider.getModel();
    if (value != model.getValue()) model.setValue(value);
  }

  static boolean adjust(JSlider slider, int value, int action) {
    if (action != 0 && action != 1) return false;
    slider.setValue(value + (action == 0 ? 1 : -1));
    return true;
  }

  static String describeAdjustment(int action) {
    return action == 0 ? AccessibleAction.INCREMENT : action == 1 ? AccessibleAction.DECREMENT : null;
  }

  static java.awt.Component contents(java.awt.Component value) {
    if (value == null) throw new IllegalArgumentException("Popup.getPopup must be passed non-null contents");
    return value;
  }

  static LookAndFeel createLookAndFeel(String name, UIManager.LookAndFeelInfo[] installed)
      throws UnsupportedLookAndFeelException {
    Objects.requireNonNull(name);
    if (name.equals("GTK look and feel")) name = "GTK+";
    for (UIManager.LookAndFeelInfo info : installed) {
      if (!info.getName().equals(name)) continue;
      try {
        Class<?> type = Class.forName(info.getClassName(), true, UIManager.class.getClassLoader());
        LookAndFeel laf = type.asSubclass(LookAndFeel.class).getConstructor().newInstance();
        if (laf.isSupportedLookAndFeel()) return laf;
      } catch (ReflectiveOperationException ignored) {
        // A listed platform implementation may be absent from this runtime.
      }
    }
    throw new UnsupportedLookAndFeelException(name);
  }

  static java.awt.Color showDialog(java.awt.Component parent, String title, java.awt.Color initial, boolean transparency) {
    if (java.awt.GraphicsEnvironment.isHeadless()) throw new java.awt.HeadlessException();
    JColorChooser chooser = new JColorChooser(initial == null ? java.awt.Color.WHITE : initial);
    for (javax.swing.colorchooser.AbstractColorChooserPanel panel : chooser.getChooserPanels())
      panel.setColorTransparencySelectionEnabled(transparency);
    java.awt.Color[] selection = new java.awt.Color[1];
    JDialog dialog = JColorChooser.createDialog(parent, title, true, chooser,
        event -> selection[0] = chooser.getColor(), null);
    try {
      dialog.setVisible(true);
      return selection[0];
    } finally {
      dialog.dispose();
    }
  }

  public static int getIconWidth(Icon icon, SynthContext context) {
    return icon instanceof SynthIcon ? ((SynthIcon)icon).getIconWidth(context) : icon == null ? 0 : icon.getIconWidth();
  }

  public static int getIconHeight(Icon icon, SynthContext context) {
    return icon instanceof SynthIcon ? ((SynthIcon)icon).getIconHeight(context) : icon == null ? 0 : icon.getIconHeight();
  }

  public static void paintIcon(Icon icon, SynthContext context, Graphics g, int x, int y, int width, int height) {
    if (icon instanceof SynthIcon) ((SynthIcon)icon).paintIcon(context, g, x, y, width, height);
    else if (icon != null) icon.paintIcon(context.getComponent(), g, x, y);
  }

  private static boolean complex(String text) {
    return Font.textRequiresLayout(text.toCharArray(), 0, text.length());
  }

  private static TextLayout layout(JComponent component, String text, Font font, FontRenderContext context) {
    Object shaping = component == null ? null : component.getClientProperty(TextAttribute.NUMERIC_SHAPING);
    if (shaping == null) return new TextLayout(text, font, context);
    Map<TextAttribute, Object> style = new HashMap<>();
    style.put(TextAttribute.FONT, font);
    style.put(TextAttribute.NUMERIC_SHAPING, shaping);
    return new TextLayout(text, style, context);
  }

  public static float getStringWidth(JComponent component, FontMetrics metrics, String text) {
    if (text == null || text.isEmpty()) return 0;
    if (component != null && component.getClientProperty(TextAttribute.NUMERIC_SHAPING) != null && complex(text))
      return layout(component, text, metrics.getFont(), metrics.getFontRenderContext()).getAdvance();
    return (float)metrics.getFont().getStringBounds(text, metrics.getFontRenderContext()).getWidth();
  }

  public static void drawString(JComponent component, Graphics2D g, String text, float x, float y) {
    if (text == null || text.isEmpty()) return;
    RenderingHints.Key aa = RenderingHints.KEY_TEXT_ANTIALIASING, lcd = RenderingHints.KEY_TEXT_LCD_CONTRAST;
    Object hint = component == null ? null : component.getClientProperty(aa);
    Object contrast = hint == null ? null : component.getClientProperty(lcd);
    Object saved = hint == null ? null : g.getRenderingHint(aa);
    Object savedContrast = contrast == null ? null : g.getRenderingHint(lcd);
    try {
      if (hint != null && hint != saved) g.setRenderingHint(aa, hint);
      if (contrast != null && !contrast.equals(savedContrast)) g.setRenderingHint(lcd, contrast);
      if (component != null && component.getClientProperty(TextAttribute.NUMERIC_SHAPING) != null && complex(text))
        layout(component, text, g.getFont(), g.getFontRenderContext()).draw(g, x, y);
      else if (hint != null)
        g.drawString(text, x, y);
      else
        g.drawString(text, (int)x, (int)y);
    } finally {
      if (saved != null && saved != hint) g.setRenderingHint(aa, saved);
      if (savedContrast != null && !savedContrast.equals(contrast)) g.setRenderingHint(lcd, savedContrast);
    }
  }

  public static void drawStringUnderlineCharAt(JComponent component, Graphics2D g, String text,
                                              int index, float x, float y) {
    drawString(component, g, text, x, y);
    if (text == null || index < 0 || index >= text.length()) return;
    int width;
    if (complex(text)) {
      TextLayout run = layout(component, text, g.getFont(), g.getFontRenderContext());
      Rectangle bounds = run.getVisualHighlightShape(TextHitInfo.leading(index), TextHitInfo.trailing(index)).getBounds();
      x += bounds.x;
      width = bounds.width;
    } else {
      FontMetrics metrics = g.getFontMetrics();
      x += metrics.stringWidth(text.substring(0, index));
      width = metrics.charWidth(text.charAt(index));
    }
    g.fillRect((int)x, (int)y + 1, width, 1);
  }
}
