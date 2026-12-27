package javax.print.attribute.standard;

import java.awt.Window;
import javax.print.attribute.Attribute;
import javax.print.attribute.PrintRequestAttribute;

public final class DialogOwner implements PrintRequestAttribute {
  private static final long serialVersionUID = -1901909867156076547L;
  private final Window owner;

  public DialogOwner() { this(null); }
  public DialogOwner(Window owner) { this.owner = owner; }
  public Window getOwner() { return owner; }
  public final Class<? extends Attribute> getCategory() { return DialogOwner.class; }
  public final String getName() { return "dialog-owner"; }
}
