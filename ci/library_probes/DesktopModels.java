package classes.modern_test;

import java.awt.datatransfer.DataFlavor;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.Collections;
import javax.accessibility.AccessibleAction;
import javax.accessibility.AccessibleContext;
import javax.swing.*;
import javax.swing.event.*;
import javax.swing.plaf.LayerUI;

public class DesktopModels {
  static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  static final class Events implements ListDataListener {
    String log = "";
    public void intervalAdded(ListDataEvent e) { log += e.getIndex0() + "-" + e.getIndex1() + ","; }
    public void intervalRemoved(ListDataEvent e) { throw new AssertionError(); }
    public void contentsChanged(ListDataEvent e) { throw new AssertionError(); }
  }

  static final class Verifier extends InputVerifier {
    boolean allow;
    int sources, targets;
    public boolean verify(JComponent input) { sources++; return allow; }
    public boolean verifyTarget(JComponent target) { targets++; return false; }
  }

  static final class Slider extends JSlider {
    @Override public void updateUI() {}
  }

  static final class ListBox extends JList<String> {
    ListBox() { super(new String[]{"a", "b"}); }
    @Override public void updateUI() {}
  }

  public static void main(String[] args) throws Exception {
    DefaultListModel<Integer> list = new DefaultListModel<>();
    Events records = new Events();
    list.addListDataListener(records);
    list.addAll(Arrays.asList(1, 3));
    list.addAll(1, Collections.singleton(2));
    list.addAll(3, Collections.emptyList());
    check(Arrays.equals(list.toArray(), new Object[]{1, 2, 3}));
    check(records.log.equals("0-1,1-1,"));
    try {
      list.addAll(4, Collections.emptyList());
      throw new AssertionError();
    } catch (ArrayIndexOutOfBoundsException expected) {}
    DefaultComboBoxModel<String> combo = new DefaultComboBoxModel<>();
    combo.addListDataListener(records);
    combo.addAll(Arrays.asList("x", "z"));
    combo.addAll(1, Collections.singleton("y"));
    check(combo.getSelectedItem() == null && combo.getElementAt(1).equals("y"));
    check(records.log.equals("0-1,1-1,0-1,1-1,"));
    try {
      combo.addAll(null);
      throw new AssertionError();
    } catch (NullPointerException expected) {}
    System.out.println("models|order|notifications|selection|errors");

    Verifier verifier = new Verifier();
    check(!verifier.shouldYieldFocus(null, null));
    check(verifier.sources == 1 && verifier.targets == 0);
    verifier.allow = true;
    check(!verifier.shouldYieldFocus(null, null));
    check(verifier.sources == 2 && verifier.targets == 1);
    check(ButtonModel.class.getDeclaredMethod("getGroup").isDefault());
    check(!Modifier.isFinal(SwingPropertyChangeSupport.class.getDeclaredMethod("isNotifyOnEDT").getModifiers()));
    for (String name : new String[]{"selectionHtmlFlavor", "fragmentHtmlFlavor", "allHtmlFlavor"})
      check(DataFlavor.class.getDeclaredField(name).getModifiers() == (Modifier.PUBLIC | Modifier.STATIC | Modifier.FINAL));
    Method image = LayerUI.class.getMethod("imageUpdate", java.awt.Image.class,
        int.class, int.class, int.class, int.class, int.class, JLayer.class);
    check(image.getGenericParameterTypes()[6].getTypeName().equals("javax.swing.JLayer<? extends V>"));
    System.out.println("focus|target|defaults|modifiers|generic");

    java.awt.Toolkit toolkit = java.awt.Toolkit.getDefaultToolkit();
    check(toolkit == java.awt.Toolkit.getDefaultToolkit());
    try {
      toolkit.getMenuShortcutKeyMaskEx();
      throw new AssertionError();
    } catch (java.awt.HeadlessException expected) {}

    Slider slider = new Slider();
    AccessibleContext context = slider.getAccessibleContext();
    AccessibleAction act = context.getAccessibleAction();
    check(act.getAccessibleActionCount() == 2 && act == context);
    check(act.getAccessibleActionDescription(0).equals(AccessibleAction.INCREMENT));
    check(act.getAccessibleActionDescription(1).equals(AccessibleAction.DECREMENT));
    check(act.getAccessibleActionDescription(2) == null && !act.doAccessibleAction(-1));
    StringBuilder changed = new StringBuilder();
    context.addPropertyChangeListener(event -> {
      if (AccessibleContext.ACCESSIBLE_VALUE_PROPERTY.equals(event.getPropertyName()))
        changed.append(event.getNewValue()).append(',');
    });
    check(act.doAccessibleAction(0) && slider.getValue() == 51);
    slider.getModel().setValue(23);
    check(act.doAccessibleAction(1) && slider.getValue() == 22);
    check(changed.toString().equals("51,23,22,"));
    System.out.println("slider|actions|model|changes");

    ListBox box = new ListBox();
    AccessibleContext item = box.getAccessibleContext().getAccessibleChild(1).getAccessibleContext();
    AccessibleAction click = (AccessibleAction)item;
    check(click.getAccessibleActionCount() == 1 && !click.doAccessibleAction(1));
    check(click.doAccessibleAction(0) && box.getSelectedIndex() == 1);
    System.out.println("list|click|selection");
  }
}
