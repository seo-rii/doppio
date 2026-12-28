package classes.modern_test;

import java.awt.Component;
import java.awt.GraphicsEnvironment;
import java.awt.Rectangle;
import java.awt.event.ActionEvent;
import java.awt.event.FocusEvent.Cause;
import java.awt.geom.Path2D;
import java.awt.geom.Rectangle2D;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import javax.swing.AbstractAction;
import javax.swing.Action;

public class ComponentPolicies extends Component {
  private String trace = "";
  private boolean focusable = true;
  private boolean shown = true;

  public boolean isFocusable() { trace += "F"; return focusable; }
  public boolean isVisible() { trace += "V"; return shown; }

  private static void check(boolean valid) {
    if (!valid) throw new AssertionError();
  }

  private static String sample(Object region) throws Exception {
    if (region == null) return "null";
    Method contains = region.getClass().getMethod("contains", int.class, int.class);
    StringBuilder bits = new StringBuilder();
    for (int y = 0; y < 4; y++) {
      for (int x = 0; x < 5; x++) bits.append((boolean)contains.invoke(region, x, y) ? '1' : '0');
    }
    return bits.toString();
  }

  private static final class Toggle extends AbstractAction {
    int reads;
    boolean enabled;
    public void actionPerformed(ActionEvent event) { throw new AssertionError(); }
    public boolean isEnabled() { reads++; return enabled; }
  }

  public static void main(String[] args) throws Exception {
    check(GraphicsEnvironment.isHeadless());
    check(Modifier.isProtected(Component.class.getDeclaredMethod("requestFocus", boolean.class, Cause.class).getModifiers()));
    check(Component.class.getMethod("requestFocus", Cause.class).getReturnType() == void.class);
    ComponentPolicies target = new ComponentPolicies();
    check(!target.isDisplayable());
    for (Cause cause : Cause.values()) {
      target.trace = "";
      target.requestFocus(cause);
      check(!target.requestFocus(true, cause));
      check(!target.requestFocusInWindow(cause));
      check("FVFVFV".equals(target.trace));
    }
    target.focusable = false;
    target.trace = "";
    check(!target.requestFocusInWindow(null) && "F".equals(target.trace));
    target.focusable = true;
    target.shown = false;
    target.trace = "";
    check(!target.requestFocus(false, null) && "FV".equals(target.trace));
    System.out.println("focus|peerless|causes|visibility|eligibility");

    Field field = Component.class.getDeclaredField("mixingCutoutRegion");
    field.setAccessible(true);
    check(field.get(target) == null);
    Rectangle bounds = new Rectangle(1, 1, 3, 2);
    target.setMixingCutoutShape(bounds);
    bounds.setBounds(0, 0, 0, 0);
    System.out.println("rectangle|" + sample(field.get(target)));
    target.setMixingCutoutShape(new Rectangle());
    System.out.println("empty|" + sample(field.get(target)));

    Path2D.Float shape = new Path2D.Float(Path2D.WIND_EVEN_ODD);
    shape.append(new Rectangle2D.Float(0, 0, 5, 4), false);
    shape.append(new Rectangle2D.Float(1, 1, 3, 2), false);
    target.setMixingCutoutShape(shape);
    System.out.println("hole|" + sample(field.get(target)));
    shape.setWindingRule(Path2D.WIND_NON_ZERO);
    target.setMixingCutoutShape(shape);
    System.out.println("solid|" + sample(field.get(target)));
    shape.reset();
    shape.moveTo(0, 0);
    shape.lineTo(5, 0);
    shape.lineTo(0, 4);
    target.setMixingCutoutShape(shape);
    System.out.println("triangle|" + sample(field.get(target)));
    target.setMixingCutoutShape(null);
    check(field.get(target) == null);

    Toggle toggle = new Toggle();
    Action asAction = toggle;
    check(Action.class.getMethod("accept", Object.class).isDefault());
    check(!asAction.accept(null));
    toggle.enabled = true;
    check(asAction.accept(target) && toggle.reads == 2);
    System.out.println("action|default|dispatch|enabled");
  }
}
