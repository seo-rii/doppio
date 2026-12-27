package java.awt;

import java.awt.desktop.*;
import java.awt.peer.DesktopPeer;
import java.io.File;
import java.io.IOException;
import java.net.URI;
import javax.swing.JMenuBar;

public class Desktop {
  public enum Action {
    OPEN, EDIT, PRINT, MAIL, BROWSE,
    APP_EVENT_FOREGROUND, APP_EVENT_HIDDEN, APP_EVENT_REOPENED, APP_EVENT_SCREEN_SLEEP,
    APP_EVENT_SYSTEM_SLEEP, APP_EVENT_USER_SESSION, APP_ABOUT, APP_PREFERENCES, APP_OPEN_FILE,
    APP_PRINT_FILE, APP_OPEN_URI, APP_QUIT_HANDLER, APP_QUIT_STRATEGY, APP_SUDDEN_TERMINATION,
    APP_REQUEST_FOREGROUND, APP_HELP_VIEWER, APP_MENU_BAR, BROWSE_FILE_DIR, MOVE_TO_TRASH
  }

  // Preserve the Java 8 peer contract. Only an extended peer can advertise
  // the newer features and receive application event registrations.
  interface ExtendedPeer extends DesktopPeer {
    void addAppEventListener(SystemEventListener listener);
    void removeAppEventListener(SystemEventListener listener);
    void setAboutHandler(AboutHandler handler);
    void setPreferencesHandler(PreferencesHandler handler);
    void setOpenFileHandler(OpenFilesHandler handler);
    void setPrintFileHandler(PrintFilesHandler handler);
    void setOpenURIHandler(OpenURIHandler handler);
    void setQuitHandler(QuitHandler handler);
    void setQuitStrategy(QuitStrategy strategy);
    void enableSuddenTermination();
    void disableSuddenTermination();
    void requestForeground(boolean allWindows);
    void openHelpViewer();
    void setDefaultMenuBar(JMenuBar menu);
    void browseFileDirectory(File file);
    boolean moveToTrash(File file);
  }

  private final DesktopPeer peer;
  private static Desktop instance;

  private Desktop() { peer = Toolkit.getDefaultToolkit().createDesktopPeer(this); }

  public static boolean isDesktopSupported() {
    if (GraphicsEnvironment.isHeadless()) return false;
    Toolkit toolkit = Toolkit.getDefaultToolkit();
    return toolkit instanceof sun.awt.SunToolkit && ((sun.awt.SunToolkit)toolkit).isDesktopSupported();
  }

  public static synchronized Desktop getDesktop() {
    if (GraphicsEnvironment.isHeadless()) throw new HeadlessException();
    if (!isDesktopSupported()) throw new UnsupportedOperationException("Desktop API is not supported on the current platform");
    if (instance == null) instance = new Desktop();
    return instance;
  }

  public boolean isSupported(Action action) {
    return (action.ordinal() <= Action.BROWSE.ordinal() || peer instanceof ExtendedPeer) && peer.isSupported(action);
  }

  private void check(Action action) {
    if (!isSupported(action)) throw new UnsupportedOperationException(action.name());
  }

  private ExtendedPeer extension(Action action) {
    check(action);
    return (ExtendedPeer)peer;
  }

  private static File existing(File file) {
    File copy = new File(file.getPath());
    if (!copy.exists()) throw new IllegalArgumentException("Missing file: " + copy);
    return copy;
  }

  private void launch(Action action) {
    SecurityManager manager = System.getSecurityManager();
    if (manager != null) {
      manager.checkPermission(new AWTPermission("showWindowWithoutWarningBanner"));
      manager.checkExec("<<ALL FILES>>");
    }
    check(action);
  }

  public void open(File file) throws IOException {
    launch(Action.OPEN);
    peer.open(existing(file));
  }

  public void edit(File file) throws IOException {
    launch(Action.EDIT);
    File target = existing(file);
    target.canWrite();
    peer.edit(target);
  }

  public void print(File file) throws IOException {
    launch(Action.PRINT);
    SecurityManager manager = System.getSecurityManager();
    if (manager != null) manager.checkPrintJobAccess();
    peer.print(existing(file));
  }

  public void browse(URI uri) throws IOException {
    launch(Action.BROWSE);
    peer.browse(java.util.Objects.requireNonNull(uri));
  }

  public void mail() throws IOException { mail(URI.create("mailto:?")); }

  public void mail(URI uri) throws IOException {
    launch(Action.MAIL);
    if (!"mailto".equalsIgnoreCase(uri.getScheme())) throw new IllegalArgumentException("Invalid mail URI");
    peer.mail(uri);
  }

  public void addAppEventListener(SystemEventListener listener) {
    if (peer instanceof ExtendedPeer) ((ExtendedPeer)peer).addAppEventListener(listener);
  }
  public void removeAppEventListener(SystemEventListener listener) {
    if (peer instanceof ExtendedPeer) ((ExtendedPeer)peer).removeAppEventListener(listener);
  }
  public void setAboutHandler(AboutHandler handler) { extension(Action.APP_ABOUT).setAboutHandler(handler); }
  public void setPreferencesHandler(PreferencesHandler handler) {
    extension(Action.APP_PREFERENCES).setPreferencesHandler(handler);
  }
  public void setOpenFileHandler(OpenFilesHandler handler) { extension(Action.APP_OPEN_FILE).setOpenFileHandler(handler); }
  public void setPrintFileHandler(PrintFilesHandler handler) {
    extension(Action.APP_PRINT_FILE).setPrintFileHandler(handler);
  }
  public void setOpenURIHandler(OpenURIHandler handler) { extension(Action.APP_OPEN_URI).setOpenURIHandler(handler); }
  public void setQuitHandler(QuitHandler handler) { extension(Action.APP_QUIT_HANDLER).setQuitHandler(handler); }
  public void setQuitStrategy(QuitStrategy strategy) { extension(Action.APP_QUIT_STRATEGY).setQuitStrategy(strategy); }
  public void enableSuddenTermination() { extension(Action.APP_SUDDEN_TERMINATION).enableSuddenTermination(); }
  public void disableSuddenTermination() { extension(Action.APP_SUDDEN_TERMINATION).disableSuddenTermination(); }
  public void requestForeground(boolean allWindows) { extension(Action.APP_REQUEST_FOREGROUND).requestForeground(allWindows); }
  public void openHelpViewer() { extension(Action.APP_HELP_VIEWER).openHelpViewer(); }
  public void setDefaultMenuBar(JMenuBar menu) { extension(Action.APP_MENU_BAR).setDefaultMenuBar(menu); }
  public void browseFileDirectory(File file) { extension(Action.BROWSE_FILE_DIR).browseFileDirectory(existing(file)); }
  public boolean moveToTrash(File file) { return extension(Action.MOVE_TO_TRASH).moveToTrash(existing(file)); }
}
