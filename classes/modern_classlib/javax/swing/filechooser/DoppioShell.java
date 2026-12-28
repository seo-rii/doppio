package javax.swing.filechooser;

import java.awt.Image;
import java.io.File;
import java.io.FileNotFoundException;
import java.util.Objects;
import javax.swing.Icon;
import javax.swing.ImageIcon;
import javax.swing.UIManager;
import sun.awt.shell.ShellFolder;

final class DoppioShell {
  private DoppioShell() {}

  static boolean isLink(FileSystemView view, File file) {
    try { return ShellFolder.getShellFolder(Objects.requireNonNull(file, "file is null")).isLink(); }
    catch (FileNotFoundException absent) { return false; }
  }

  static File getLinkLocation(FileSystemView view, File file) throws FileNotFoundException {
    ShellFolder folder;
    try { folder = ShellFolder.getShellFolder(Objects.requireNonNull(file, "file is null")); }
    catch (FileNotFoundException absent) { return null; }
    return folder.isLink() ? folder.getLinkLocation() : null;
  }

  static Icon getSystemIcon(FileSystemView view, File file, int width, int height) {
    if (width <= 0 || height <= 0) throw new IllegalArgumentException("Icon size can not be below 1");
    if (file == null) throw new IllegalArgumentException("The file reference should not be null");
    if (!file.exists()) return null;
    try {
      ShellFolder folder = ShellFolder.getShellFolder(file);
      Image icon = folder.getIcon(width > 16 || height > 16);
      if (icon != null) {
        if (icon.getWidth(null) != width || icon.getHeight(null) != height)
          icon = icon.getScaledInstance(width, height, Image.SCALE_SMOOTH);
        return new ImageIcon(icon, folder.getFolderType());
      }
    } catch (FileNotFoundException disappeared) {
      return null;
    }
    return UIManager.getIcon(file.isDirectory() ? "FileView.directoryIcon" : "FileView.fileIcon");
  }
}
