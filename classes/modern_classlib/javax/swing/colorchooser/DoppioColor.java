package javax.swing.colorchooser;

import java.awt.Color;
import java.awt.Container;

final class DoppioColor {
  private DoppioColor() {}

  static boolean visible(SlidingSpinner alpha) {
    return alpha.getLabel().isVisible();
  }

  static Color color(int value, SlidingSpinner alpha) {
    return new Color(value, visible(alpha));
  }

  static void notifyChooser(ColorPanel panel, Color value) {
    Container parent = panel.getParent();
    if (parent instanceof ColorChooserPanel) {
      ((ColorChooserPanel)parent).setSelectedColor(value);
      parent.repaint();
    }
  }

  static void setColorTransparencySelectionEnabled(ColorChooserPanel chooser, boolean enabled,
                                                    ColorPanel panel, SlidingSpinner alpha) {
    boolean old = visible(alpha);
    if (enabled != old) {
      alpha.setVisible(enabled);
      panel.colorChanged();
      chooser.firePropertyChange("TransparencyEnabled", old, enabled);
    }
  }
}
