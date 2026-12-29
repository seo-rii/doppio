package javax.swing.plaf.basic;

import java.awt.Dimension;
import java.awt.Font;
import java.awt.Insets;
import java.awt.Point;
import java.awt.Rectangle;
import java.awt.Shape;
import java.awt.geom.Point2D;
import java.awt.geom.Rectangle2D;
import java.beans.PropertyChangeEvent;
import javax.swing.JComponent;
import javax.swing.JFormattedTextField;
import javax.swing.JSpinner;
import javax.swing.UIManager;
import javax.swing.plaf.FontUIResource;
import javax.swing.plaf.TextUI;
import javax.swing.plaf.UIResource;
import javax.swing.text.AbstractDocument;
import javax.swing.text.BadLocationException;
import javax.swing.text.Document;
import javax.swing.text.JTextComponent;
import javax.swing.text.Position.Bias;
import javax.swing.text.View;

/** Coordinates for the legacy TextUI defaults and the BasicTextUI view tree. */
public final class DoppioText {
  private DoppioText() {}

  static Font spinnerFont(JSpinner spinner) {
    Font font = spinner.getFont();
    return font == null ? null : new FontUIResource(font);
  }

  static void installSpinnerFont(JSpinner spinner) {
    JComponent editor = spinner.getEditor();
    if (editor instanceof JSpinner.DefaultEditor) {
      JFormattedTextField field = ((JSpinner.DefaultEditor)editor).getTextField();
      if (field != null && field.getFont() instanceof UIResource) field.setFont(spinnerFont(spinner));
    }
  }

  static int initialMargin(JTextComponent text) {
    Object value = text.getClientProperty("caretWidth");
    if (!(value instanceof Number)) value = UIManager.get("Caret.width");
    int pixels = value instanceof Number ? ((Number)value).intValue() : -1;
    return pixels >= 0 ? pixels : 1;
  }

  static int changedMargin(PropertyChangeEvent event, int previous) {
    if ("caretWidth".equals(event.getPropertyName()) && event.getNewValue() instanceof Number) {
      int pixels = ((Number)event.getNewValue()).intValue();
      if (pixels >= 0) return pixels;
    }
    return previous;
  }

  static Rectangle reserveCaret(Rectangle area, int margin) {
    if (area != null) area.width -= margin;
    return area;
  }

  static Dimension includeCaret(Dimension size, int margin) {
    size.width = (int)Math.min(Integer.MAX_VALUE, (long)size.width + margin);
    return size;
  }

  static Dimension getPreferredSize(BasicTextUI ui, JComponent component, int margin) {
    Document document = ui.editor.getDocument();
    Insets insets = component.getInsets();
    Dimension size = component.getSize();
    AbstractDocument lock = document instanceof AbstractDocument ? (AbstractDocument)document : null;
    if (lock != null) lock.readLock();
    try {
      View root = ui.rootView;
      int horizontal = insets.left + insets.right + margin;
      int vertical = insets.top + insets.bottom;
      // Reserve the caret before layout too, since wrapping can affect height.
      if (size.width > horizontal && size.height > vertical)
        root.setSize(size.width - horizontal, size.height - vertical);
      else if (size.width == 0 && size.height == 0)
        root.setSize(Integer.MAX_VALUE, Integer.MAX_VALUE);
      size.width = (int)Math.min(Integer.MAX_VALUE, (long)root.getPreferredSpan(View.X_AXIS) +
          insets.left + insets.right + margin);
      size.height = (int)Math.min(Integer.MAX_VALUE, (long)root.getPreferredSpan(View.Y_AXIS) +
          insets.top + insets.bottom);
      return size;
    } finally {
      if (lock != null) lock.readUnlock();
    }
  }

  static Rectangle2D modelToView2D(BasicTextUI ui, JTextComponent component, int position, Bias bias)
      throws BadLocationException {
    Document document = ui.editor.getDocument();
    AbstractDocument lock = document instanceof AbstractDocument ? (AbstractDocument)document : null;
    if (lock != null) lock.readLock();
    try {
      Rectangle area = ui.getVisibleEditorRect();
      if (area == null) return null;
      View root = ui.rootView;
      root.setSize(area.width, area.height);
      Shape shape = root.modelToView(position, area, bias);
      return shape == null ? null : shape.getBounds2D();
    } finally {
      if (lock != null) lock.readUnlock();
    }
  }

  static int viewToModel2D(BasicTextUI ui, JTextComponent component, Point2D point, Bias[] bias) {
    float x = (float)point.getX(), y = (float)point.getY();
    Document document = ui.editor.getDocument();
    AbstractDocument lock = document instanceof AbstractDocument ? (AbstractDocument)document : null;
    if (lock != null) lock.readLock();
    try {
      Rectangle area = ui.getVisibleEditorRect();
      if (area == null) return -1;
      View root = ui.rootView;
      root.setSize(area.width, area.height);
      return root.viewToModel(x, y, area, bias);
    } finally {
      if (lock != null) lock.readUnlock();
    }
  }

  public static Rectangle2D modelToView2D(TextUI ui, JTextComponent component, int position, Bias bias)
      throws BadLocationException {
    return ui.modelToView(component, position, bias);
  }

  private static Point integerPoint(Point2D point) {
    return new Point((int)point.getX(), (int)point.getY());
  }

  public static int viewToModel2D(TextUI ui, JTextComponent component, Point2D point, Bias[] bias) {
    return ui.viewToModel(component, integerPoint(point), bias);
  }

  public static String getToolTipText2D(TextUI ui, JTextComponent component, Point2D point) {
    return ui.getToolTipText(component, integerPoint(point));
  }

  public static Rectangle2D modelToView2D(JTextComponent component, int position)
      throws BadLocationException {
    return component.getUI().modelToView2D(component, position, Bias.Forward);
  }

  public static int viewToModel2D(JTextComponent component, Point2D point) {
    return component.getUI().viewToModel2D(component, point, new Bias[1]);
  }
}
