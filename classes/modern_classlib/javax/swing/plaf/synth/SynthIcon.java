package javax.swing.plaf.synth;

import java.awt.Component;
import java.awt.Graphics;
import javax.swing.Icon;

public interface SynthIcon extends Icon {
  void paintIcon(SynthContext context, Graphics graphics, int x, int y, int width, int height);
  int getIconWidth(SynthContext context);
  int getIconHeight(SynthContext context);

  default void paintIcon(Component component, Graphics graphics, int x, int y) {
    paintIcon(null, graphics, x, y, getIconWidth(), getIconHeight());
  }

  default int getIconWidth() { return getIconWidth(null); }
  default int getIconHeight() { return getIconHeight(null); }
}
