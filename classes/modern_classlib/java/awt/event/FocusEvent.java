package java.awt.event;

import java.awt.Component;
import sun.awt.AppContext;
import sun.awt.SunToolkit;

public class FocusEvent extends ComponentEvent {
  private static final long serialVersionUID = 523753786457416396L;
  public static final int FOCUS_FIRST = 1004, FOCUS_LAST = 1005;
  public static final int FOCUS_GAINED = FOCUS_FIRST, FOCUS_LOST = FOCUS_LAST;

  public enum Cause {
    UNKNOWN, MOUSE_EVENT, TRAVERSAL, TRAVERSAL_UP, TRAVERSAL_DOWN,
    TRAVERSAL_FORWARD, TRAVERSAL_BACKWARD, ROLLBACK, UNEXPECTED,
    ACTIVATION, CLEAR_GLOBAL_FOCUS_OWNER
  }

  boolean temporary;
  transient Component opposite;
  private final Cause cause;

  public FocusEvent(Component source, int id) { this(source, id, false); }
  public FocusEvent(Component source, int id, boolean temporary) { this(source, id, temporary, null); }

  public FocusEvent(Component source, int id, boolean temporary, Component opposite) {
    this(source, id, temporary, opposite, Cause.UNKNOWN);
  }

  public FocusEvent(Component source, int id, boolean temporary, Component opposite, Cause cause) {
    super(source, id);
    if (cause == null) throw new IllegalArgumentException("null cause");
    this.temporary = temporary;
    this.opposite = opposite;
    this.cause = cause;
  }

  public boolean isTemporary() { return temporary; }

  public Component getOppositeComponent() {
    return opposite != null && SunToolkit.targetToAppContext(opposite) == AppContext.getAppContext()
      ? opposite : null;
  }

  // Streams from pre-cause releases have no cause field.
  public final Cause getCause() { return cause == null ? Cause.UNKNOWN : cause; }

  public String paramString() {
    String kind = id == FOCUS_GAINED ? "FOCUS_GAINED" : id == FOCUS_LOST ? "FOCUS_LOST" : "unknown type";
    return kind + (temporary ? ",temporary" : ",permanent")
      + ",opposite=" + getOppositeComponent() + ",cause=" + getCause();
  }
}
