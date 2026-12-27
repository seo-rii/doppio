package classes.modern_test;

import java.awt.Component;
import java.awt.Desktop;
import java.awt.event.FocusEvent;
import java.awt.GraphicsEnvironment;
import java.awt.HeadlessException;
import java.awt.Taskbar;
import java.awt.desktop.*;
import java.net.URI;
import java.util.Collections;
import java.util.EventListener;

public final class HeadlessDesktop {
  static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
  }

  static void headless(Runnable operation) {
    try {
      operation.run();
      throw new AssertionError("headless operation succeeded");
    } catch (HeadlessException expected) {}
  }

  static void events() {
    headless(() -> new AboutEvent());
    headless(() -> new AppForegroundEvent());
    headless(() -> new AppHiddenEvent());
    headless(() -> new AppReopenedEvent());
    headless(() -> new OpenFilesEvent(Collections.emptyList(), "search"));
    headless(() -> new OpenURIEvent(URI.create("file:/example")));
    headless(() -> new PreferencesEvent());
    headless(() -> new PrintFilesEvent(null));
    headless(() -> new QuitEvent());
    headless(() -> new ScreenSleepEvent());
    headless(() -> new SystemSleepEvent());
    headless(() -> new UserSessionEvent(UserSessionEvent.Reason.CONSOLE));
    check(AppEvent.class.isAssignableFrom(OpenFilesEvent.class), "file event");
    check(FilesEvent.class.isAssignableFrom(PrintFilesEvent.class), "print event");
  }

  static void callbacks() {
    int[] counts = new int[3];
    AppReopenedListener listener = event -> counts[0]++;
    check(listener instanceof SystemEventListener && listener instanceof EventListener, "listener base");
    listener.appReopened(null);
    QuitResponse response = new QuitResponse() {
      public void performQuit() { counts[1]++; }
      public void cancelQuit() { counts[2]++; }
    };
    QuitHandler quit = (event, answer) -> answer.cancelQuit();
    quit.handleQuitRequestWith(null, response);
    check(counts[0] == 1 && counts[1] == 0 && counts[2] == 1, "handler delivery");
    check(UserSessionEvent.Reason.valueOf("LOCK").ordinal()==3 &&
      QuitStrategy.CLOSE_ALL_WINDOWS.ordinal()==1, "event enum order");
  }

  static void signatures() throws Exception {
    Class<Desktop> type = Desktop.class;
    type.getMethod("addAppEventListener", SystemEventListener.class);
    type.getMethod("removeAppEventListener", SystemEventListener.class);
    type.getMethod("setAboutHandler", AboutHandler.class);
    type.getMethod("setPreferencesHandler", PreferencesHandler.class);
    type.getMethod("setOpenFileHandler", OpenFilesHandler.class);
    type.getMethod("setOpenURIHandler", OpenURIHandler.class);
    type.getMethod("setPrintFileHandler", PrintFilesHandler.class);
    type.getMethod("setQuitHandler", QuitHandler.class);
    type.getMethod("setQuitStrategy", QuitStrategy.class);
    type.getMethod("requestForeground", boolean.class);
    type.getMethod("enableSuddenTermination");
    type.getMethod("disableSuddenTermination");
    type.getMethod("openHelpViewer");
    type.getMethod("setDefaultMenuBar", javax.swing.JMenuBar.class);
    type.getMethod("browseFileDirectory", java.io.File.class);
    check(type.getMethod("moveToTrash",java.io.File.class).getReturnType()==boolean.class, "trash");
    check(Desktop.Action.values().length==24 && Desktop.Action.MOVE_TO_TRASH.ordinal()==23, "actions");
    check(Taskbar.Feature.values().length==10 && Taskbar.Feature.MENU.ordinal()==4, "features");
    check(Taskbar.State.values().length==5 && Taskbar.State.ERROR.ordinal()==4, "states");
    check(Taskbar.class.getMethod("getIconImage").getReturnType()==java.awt.Image.class, "icon");
    Taskbar.class.getMethod("setWindowProgressState",java.awt.Window.class,Taskbar.State.class);
  }

  static void focus() {
    Component source = new Component() {};
    FocusEvent old = new FocusEvent(source, FocusEvent.FOCUS_GAINED);
    check(old.getCause()==FocusEvent.Cause.UNKNOWN && !old.isTemporary(), "legacy focus");
    FocusEvent event = new FocusEvent(source, FocusEvent.FOCUS_LOST,true,null,FocusEvent.Cause.MOUSE_EVENT);
    check(event.getCause()==FocusEvent.Cause.MOUSE_EVENT && event.getComponent()==source, "focus");
    check(event.paramString().equals("FOCUS_LOST,temporary,opposite=null,cause=MOUSE_EVENT"), "focus details");
    try { new FocusEvent(source,FocusEvent.FOCUS_GAINED,false,null,null); throw new AssertionError("null cause"); }
    catch (IllegalArgumentException expected) {}
  }

  public static void main(String[] args) throws Exception {
    check(GraphicsEnvironment.isHeadless(), "explicit headless VM");
    check(!Desktop.isDesktopSupported() && !Taskbar.isTaskbarSupported(), "no desktop peers");
    headless(Desktop::getDesktop);
    headless(Taskbar::getTaskbar);
    events();
    callbacks();
    signatures();
    focus();
    System.out.println("HEADLESS|desktop|taskbar|events|callbacks|signatures|focus");
  }
}
