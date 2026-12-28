package javax.swing;

import java.util.Collection;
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
}
