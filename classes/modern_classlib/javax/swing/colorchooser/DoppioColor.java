package javax.swing.colorchooser;

import java.awt.Color;
import java.awt.Container;
import javax.swing.JFormattedTextField;
import javax.swing.JLabel;
import javax.swing.SwingConstants;

/** Model state before installation, plus the controls once a chooser needs them. */
final class DoppioColor implements java.io.Serializable {
  private static final long serialVersionUID = 1L;
  private boolean enabled = true;
  ColorPanel panel;
  DiagramComponent slider, diagram;
  JFormattedTextField text;
  JLabel label;
  private SlidingSpinner alpha;

  void prepare(ColorModel model) {
    if (panel != null) return;
    ColorPanel controls = new ColorPanel(model);
    slider = new DiagramComponent(controls, false);
    diagram = new DiagramComponent(controls, true);
    text = new JFormattedTextField();
    label = new JLabel(null, null, SwingConstants.RIGHT);
    ValueFormatter.init(6, true, text);
    panel = controls;
  }

  void attach(SlidingSpinner spinner) {
    alpha = spinner;
    update();
  }

  void update() {
    if (alpha != null && alpha.getLabel().isVisible() != enabled) {
      alpha.setVisible(enabled);
      panel.colorChanged();
    }
  }

  static Color color(int value, SlidingSpinner alpha) {
    return new Color(value, alpha.getLabel().isVisible());
  }

  static void notifyChooser(ColorPanel panel, Color value) {
    Container parent = panel.getParent();
    if (parent instanceof ColorChooserPanel) {
      ((ColorChooserPanel)parent).setSelectedColor(value);
      parent.repaint();
    }
  }

  static boolean isColorTransparencySelectionEnabled(ColorChooserPanel chooser, DoppioColor state) {
    return state.enabled;
  }

  static void setColorTransparencySelectionEnabled(ColorChooserPanel chooser, boolean enabled, DoppioColor state) {
    boolean old = state.enabled;
    if (enabled != old) {
      state.enabled = enabled;
      state.update();
      chooser.firePropertyChange("TransparencyEnabled", old, enabled);
    }
  }
}
