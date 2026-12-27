package classes.modern_test;

import java.awt.Graphics;
import java.beans.BeanProperty;
import java.beans.JavaBean;
import java.util.Arrays;
import javax.accessibility.AccessibilityProvider;
import javax.print.attribute.standard.DialogOwner;
import javax.swing.DefaultListSelectionModel;
import javax.swing.Icon;
import javax.swing.ListSelectionModel;
import javax.swing.SwingContainer;
import javax.swing.UIClientPropertyKey;
import javax.swing.plaf.synth.SynthContext;
import javax.swing.plaf.synth.SynthIcon;

@JavaBean(description="selection", defaultProperty="value")
@SwingContainer(delegate="content")
public final class DesktopValues {
  @BeanProperty(expert=true, enumerationValues={"empty","full"})
  public int getValue() { return 1; }

  static void check(boolean ok, String message) {
    if (!ok) throw new AssertionError(message);
  }

  static final class Service extends AccessibilityProvider {
    int activations;
    public String getName() { return "local"; }
    public void activate() { activations++; }
  }

  static final class Glyph implements SynthIcon, UIClientPropertyKey {
    int paints;
    public int getIconWidth(SynthContext context) { return context == null ? 9 : -1; }
    public int getIconHeight(SynthContext context) { return context == null ? 7 : -1; }
    public void paintIcon(SynthContext context, Graphics g, int x, int y, int w, int h) {
      check(context==null && g==null && x==3 && y==5 && w==9 && h==7, "icon forwarding");
      paints++;
    }
  }

  public static void main(String[] args) throws Exception {
    Class<DesktopValues> type = DesktopValues.class;
    JavaBean bean = type.getAnnotation(JavaBean.class);
    check(bean.description().equals("selection") && bean.defaultProperty().equals("value")
      && bean.defaultEventSet().isEmpty(), "bean");
    BeanProperty property = type.getMethod("getValue").getAnnotation(BeanProperty.class);
    check(property.bound() && property.expert() && !property.hidden() && !property.preferred() &&
      !property.required() && !property.visualUpdate() && property.description().isEmpty(), "property");
    String[] values = property.enumerationValues();
    values[0] = "changed";
    check(property.enumerationValues()[0].equals("empty"), "independent annotation array");
    SwingContainer container = type.getAnnotation(SwingContainer.class);
    check(container.value() && container.delegate().equals("content"), "container");

    Service service = new Service();
    AccessibilityProvider provider = service;
    provider.activate();
    check(provider.getName().equals("local") && service.activations==1, "accessibility");
    Glyph glyph = new Glyph();
    Icon icon = glyph;
    check(icon.getIconWidth()==9 && icon.getIconHeight()==7, "dimensions");
    icon.paintIcon(null,null,3,5);
    check(glyph.paints==1 && glyph instanceof UIClientPropertyKey, "paint");
    ListSelectionModel model = new DefaultListSelectionModel();
    check(model.getSelectedItemsCount()==0 && model.getSelectedIndices().length==0, "initial");
    model.setSelectionInterval(4,6);
    model.addSelectionInterval(1,1);
    model.removeSelectionInterval(5,5);
    int[] selected = model.getSelectedIndices();
    check(model.getSelectedItemsCount()==3 && Arrays.equals(selected,new int[]{1,4,6}), "selection");
    model.clearSelection();
    check(model.getSelectedItemsCount()==0 && selected[1]==4, "snapshot");

    DialogOwner owner = new DialogOwner();
    check(owner.getOwner()==null && owner.getCategory()==DialogOwner.class
      && "dialog-owner".equals(owner.getName()), "print owner");
    System.out.println("DESKTOP|annotations|icon|selection|accessibility|print");
  }
}
