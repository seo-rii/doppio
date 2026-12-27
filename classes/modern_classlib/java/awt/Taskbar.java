package java.awt;

public class Taskbar {
  public enum Feature {
    ICON_BADGE_TEXT, ICON_BADGE_NUMBER, ICON_BADGE_IMAGE_WINDOW, ICON_IMAGE, MENU,
    PROGRESS_STATE_WINDOW, PROGRESS_VALUE, PROGRESS_VALUE_WINDOW, USER_ATTENTION,
    USER_ATTENTION_WINDOW
  }
  public enum State { OFF, NORMAL, PAUSED, INDETERMINATE, ERROR }

  // A taskbar belongs to its toolkit. The retained Java 8 toolkit has no
  // taskbar peer, and the headless path must not initialize a UI toolkit.
  interface Provider {
    Peer createTaskbarPeer();
  }

  interface Peer {
    boolean isSupported(Feature feature);
    void requestUserAttention(boolean enabled, boolean critical);
    void requestWindowUserAttention(Window window);
    void setMenu(PopupMenu menu);
    PopupMenu getMenu();
    void setIconImage(Image image);
    Image getIconImage();
    void setIconBadge(String badge);
    void setWindowIconBadge(Window window, Image image);
    void setProgressValue(int value);
    void setWindowProgressValue(Window window, int value);
    void setWindowProgressState(Window window, State state);
  }

  private final Peer peer;
  private static Taskbar instance;
  private Taskbar(Peer peer) { this.peer = java.util.Objects.requireNonNull(peer); }

  public static boolean isTaskbarSupported() {
    return !GraphicsEnvironment.isHeadless() && Toolkit.getDefaultToolkit() instanceof Provider;
  }

  public static synchronized Taskbar getTaskbar() {
    if (GraphicsEnvironment.isHeadless()) throw new HeadlessException();
    if (!isTaskbarSupported()) throw new UnsupportedOperationException("Taskbar is not supported");
    if (instance == null) instance = new Taskbar(((Provider)Toolkit.getDefaultToolkit()).createTaskbarPeer());
    return instance;
  }

  public boolean isSupported(Feature feature) { return peer.isSupported(feature); }

  private void check(Feature feature) {
    if (!isSupported(feature)) throw new UnsupportedOperationException(feature.name());
  }

  public void requestUserAttention(boolean enabled, boolean critical) {
    check(Feature.USER_ATTENTION);
    peer.requestUserAttention(enabled, critical);
  }

  public void requestWindowUserAttention(Window window) {
    check(Feature.USER_ATTENTION_WINDOW);
    peer.requestWindowUserAttention(window);
  }

  public void setMenu(PopupMenu menu) {
    check(Feature.MENU);
    peer.setMenu(menu);
  }

  public PopupMenu getMenu() {
    check(Feature.MENU);
    return peer.getMenu();
  }

  public void setIconImage(Image image) {
    check(Feature.ICON_IMAGE);
    peer.setIconImage(image);
  }

  public Image getIconImage() {
    check(Feature.ICON_IMAGE);
    return peer.getIconImage();
  }

  public void setIconBadge(String badge) {
    check(Feature.ICON_BADGE_NUMBER);
    peer.setIconBadge(badge);
  }

  public void setWindowIconBadge(Window window, Image image) {
    check(Feature.ICON_BADGE_IMAGE_WINDOW);
    if (window != null) peer.setWindowIconBadge(window, image);
  }

  public void setProgressValue(int value) {
    check(Feature.PROGRESS_VALUE);
    peer.setProgressValue(value);
  }

  public void setWindowProgressValue(Window window, int value) {
    check(Feature.PROGRESS_VALUE_WINDOW);
    if (window != null) peer.setWindowProgressValue(window, value);
  }

  public void setWindowProgressState(Window window, State state) {
    check(Feature.PROGRESS_STATE_WINDOW);
    if (window != null) peer.setWindowProgressState(window, state);
  }
}
