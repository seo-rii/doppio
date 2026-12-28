package javax.swing.plaf.multi;

import java.awt.geom.Point2D;
import java.awt.geom.Rectangle2D;
import javax.swing.plaf.TextUI;
import javax.swing.text.BadLocationException;
import javax.swing.text.JTextComponent;
import javax.swing.text.Position.Bias;

/** All installed delegates receive the request. The primary UI supplies the result. */
final class DoppioMultiText {
  private DoppioMultiText() {}

  static Rectangle2D modelToView2D(MultiTextUI ui, JTextComponent component, int position, Bias bias)
      throws BadLocationException {
    Rectangle2D result = ((TextUI)ui.uis.elementAt(0)).modelToView2D(component, position, bias);
    for (int i = 1; i < ui.uis.size(); i++) {
      ((TextUI)ui.uis.elementAt(i)).modelToView2D(component, position, bias);
    }
    return result;
  }

  static int viewToModel2D(MultiTextUI ui, JTextComponent component, Point2D point, Bias[] bias) {
    int result = ((TextUI)ui.uis.elementAt(0)).viewToModel2D(component, point, bias);
    for (int i = 1; i < ui.uis.size(); i++) {
      ((TextUI)ui.uis.elementAt(i)).viewToModel2D(component, point, bias);
    }
    return result;
  }
}
