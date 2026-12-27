package javax.accessibility;

public abstract class AccessibilityProvider {
  protected AccessibilityProvider() {}
  public abstract String getName();
  public abstract void activate();
}
