package classes.modern_test;

import java.awt.*;
import java.awt.dnd.*;
import java.io.File;
import java.lang.reflect.Modifier;
import javax.swing.*;
import javax.swing.colorchooser.AbstractColorChooserPanel;
import javax.swing.colorchooser.ColorChooserComponentFactory;
import javax.swing.filechooser.FileSystemView;

public class DesktopWindows {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  static void editorFonts() {
    JSpinner spinner = new JSpinner(new SpinnerNumberModel(5, 0, 100, 1));
    JFormattedTextField field = ((JSpinner.DefaultEditor)spinner.getEditor()).getTextField();
    check(field.getFont() instanceof javax.swing.plaf.UIResource);
    check(field.getFont().equals(spinner.getFont()));
    int columns = field.getColumns();
    check(columns > 0 && field.getPreferredSize().width ==
        columns * field.getFontMetrics(spinner.getFont()).charWidth('m') + field.getInsets().left + field.getInsets().right);
    for (int size : new int[]{14, 18}) {
      Font replacement = new Font("Serif", Font.BOLD, size);
      spinner.setFont(replacement);
      check(field.getFont() instanceof javax.swing.plaf.UIResource && field.getFont().equals(replacement));
    }
    JSpinner.NumberEditor editor = new JSpinner.NumberEditor(spinner);
    spinner.setEditor(editor);
    field = editor.getTextField();
    check(field.getFont() instanceof javax.swing.plaf.UIResource && field.getFont().equals(spinner.getFont()));
    Font own = new Font("Monospaced", Font.PLAIN, 13);
    field.setFont(own);
    spinner.setFont(new Font("Dialog", Font.ITALIC, 17));
    check(field.getFont() == own);
    spinner.setUI(new javax.swing.plaf.basic.BasicSpinnerUI());
    check(field.getFont() == own);
    System.out.println("spinner|install|change|editor|override");
  }

  static class Factory extends PopupFactory {
    boolean ordinary;
    public Popup getPopup(Component owner, Component contents, int x, int y, boolean force) {
      ordinary = !force;
      return super.getPopup(owner, contents, x, y, force);
    }
  }

  static class Palette extends AbstractColorChooserPanel {
    public void updateChooser() {}
    protected void buildChooser() {}
    public String getDisplayName() { return "Custom"; }
    public Icon getSmallDisplayIcon() { return null; }
    public Icon getLargeDisplayIcon() { return null; }
  }

  public static void main(String[] args) throws Exception {
    check(GraphicsEnvironment.isHeadless());
    GraphicsEnvironment environment = GraphicsEnvironment.getLocalGraphicsEnvironment();
    check(environment.isHeadlessInstance());
    try { environment.getDefaultScreenDevice(); throw new AssertionError(); } catch (HeadlessException expected) {}
    check(Modifier.isSynchronized(Robot.class.getMethod("createMultiResolutionScreenCapture", Rectangle.class).getModifiers()));
    try { new Robot(); throw new AssertionError(); } catch (AWTException expected) {}
    try { new DragSource(); throw new AssertionError(); } catch (HeadlessException expected) {}
    check(Modifier.isProtected(DragSource.class.getDeclaredMethod("createDragSourceContext", DragGestureEvent.class,
        Cursor.class, Image.class, Point.class, java.awt.datatransfer.Transferable.class, DragSourceListener.class)
        .getModifiers()));
    try { new DragSourceContext(null, null, null, null, null, null); throw new AssertionError(); }
    catch (InvalidDnDOperationException expected) {}
    try { new DropTarget(); throw new AssertionError(); } catch (HeadlessException expected) {}
    System.out.println("peers|robot|drag|drop");

    Factory factory = new Factory();
    Component content = new Component() {};
    Popup popup = factory.getPopup(null, content, 0, 1);
    check(factory.ordinary);
    popup.show();
    popup.hide();
    Popup heavy = factory.getPopup(null, content, 1, 2, true);
    check(!factory.ordinary);
    heavy.show();
    heavy.hide();
    try { factory.getPopup(null, null, 1, 2, true); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    System.out.println("popup|dispatch|heavy|validation");

    check(UIManager.createLookAndFeel("Metal").getName().equals("Metal"));
    try { UIManager.createLookAndFeel("not-installed"); throw new AssertionError(); }
    catch (UnsupportedLookAndFeelException expected) {}
    try { UIManager.createLookAndFeel(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    check(AbstractColorChooserPanel.TRANSPARENCY_ENABLED_PROPERTY.equals("TransparencyEnabled"));
    Palette palette = new Palette();
    palette.setColorTransparencySelectionEnabled(false);
    check(palette.isColorTransparencySelectionEnabled());
    AbstractColorChooserPanel[] defaults = ColorChooserComponentFactory.getDefaultChooserPanels();
    check(defaults.length == 5);
    int adjustable = 0;
    for (AbstractColorChooserPanel panel : defaults) {
      check(panel.getDisplayName() != null && panel.getComponentCount() == 0);
      check(panel.isColorTransparencySelectionEnabled());
      int[] count = {0};
      panel.addPropertyChangeListener(AbstractColorChooserPanel.TRANSPARENCY_ENABLED_PROPERTY, e -> {
        count[0]++;
        check(e.getSource() == panel && !e.getNewValue().equals(e.getOldValue()));
        check((Boolean)e.getNewValue() == panel.isColorTransparencySelectionEnabled());
      });
      panel.setColorTransparencySelectionEnabled(false);
      panel.setColorTransparencySelectionEnabled(false);
      if (!panel.isColorTransparencySelectionEnabled()) {
        adjustable++;
        check(count[0] == 1);
      } else check(count[0] == 0);
      panel.setColorTransparencySelectionEnabled(true);
      check(panel.isColorTransparencySelectionEnabled());
      check(count[0] == 0 || count[0] == 2);
    }
    check(adjustable == 4);
    JColorChooser chooser = new JColorChooser(new Color(10, 30, 90, 120));
    check(chooser.getColor().getAlpha() == 120 && chooser.getChooserPanels().length == 5);
    int installed = 0;
    for (AbstractColorChooserPanel panel : chooser.getChooserPanels()) {
      check(panel.getColorSelectionModel() == chooser.getSelectionModel());
      panel.setColorTransparencySelectionEnabled(false);
      if (!panel.isColorTransparencySelectionEnabled()) {
        installed++;
        check(chooser.getColor().getAlpha() == 255);
      }
      panel.setColorTransparencySelectionEnabled(true);
    }
    check(installed == 4);
    Color selected = new Color(31, 52, 128, 210);
    chooser.setColor(selected);
    check(chooser.getColor().equals(selected));
    check(chooser.getPreferredSize().width > 0 && chooser.getPreferredSize().height > 0);
    System.out.println("chooser|install|toggle|selection|layout");
    editorFonts();
    try { JColorChooser.showDialog(null, "title", null, false); throw new AssertionError(); }
    catch (HeadlessException expected) {}
    System.out.println("controls|laf|palette|dialog");

    FileSystemView view = FileSystemView.getFileSystemView();
    File absent = new File("missing-icon-874099");
    check(!view.isLink(absent) && view.getLinkLocation(absent) == null);
    check(view.getSystemIcon(absent, 20, 20) == null);
    try { view.isLink(null); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { view.getLinkLocation(null); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { view.getSystemIcon(absent, 0, 20); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    try { view.getSystemIcon(null, 20, 20); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    check(view.getChooserShortcutPanelFiles() != null && view.getChooserComboBoxFiles() != null);
    System.out.println("files|links|icons|folders");
  }
}
