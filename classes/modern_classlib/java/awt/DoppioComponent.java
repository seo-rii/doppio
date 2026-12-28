package java.awt;

import java.awt.event.FocusEvent;
import sun.awt.CausedFocusEvent;

final class DoppioComponent {
  private DoppioComponent() {}

  static boolean focus(Component component, boolean temporary, boolean windowChangeAllowed,
                       FocusEvent.Cause cause) {
    // A peerless component cannot receive focus. Preserve the two virtual
    // eligibility checks without initializing a native toolkit/event queue.
    if (component.peer == null) {
      if (!component.isFocusable() || !component.isVisible() || component.peer == null) return false;
    }
    CausedFocusEvent.Cause legacy = cause == null ? null :
      cause == FocusEvent.Cause.UNEXPECTED ? CausedFocusEvent.Cause.NATIVE_SYSTEM :
      CausedFocusEvent.Cause.valueOf(cause.name());
    return component.requestFocusHelper(temporary, windowChangeAllowed, legacy);
  }
}
