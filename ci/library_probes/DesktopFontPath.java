package classes.modern_test;

import java.awt.Font;
import java.awt.GraphicsEnvironment;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Locale;

public final class DesktopFontPath {
  private static void write(File file, ByteBuffer image) throws Exception {
    try (FileOutputStream output = new FileOutputStream(file)) {
      output.write(image.array(),0,image.position());
    }
  }

  private static void check(boolean ok) { if (!ok) throw new AssertionError(); }

  public static void main(String[] args) throws Exception {
    File folder = new File("guest-fonts").getAbsoluteFile();
    check(folder.mkdir());
    File collection = new File(folder,"orbit.ttc");
    File single = new File(folder,"delta.ttf");
    File ignored = new File(folder,"rubbish.ttf");
    try {
      ByteBuffer image = ByteBuffer.allocate(4096);
      DesktopFonts.face(image,"Delta Letter");
      write(single,image);
      image.clear();
      image.putInt(0x74746366).putInt(0x10000).putInt(2).putLong(0);
      image.putInt(12,DesktopFonts.face(image,"Orbit Text"));
      image.putInt(16,DesktopFonts.face(image,"Orbit Mono"));
      write(collection,image);
      write(ignored,ByteBuffer.allocate(16).putInt(0));
      System.setProperty("sun.java2d.fontpath","append:" + folder.getPath());
      var env = GraphicsEnvironment.getLocalGraphicsEnvironment();
      var families = Arrays.asList(env.getAvailableFontFamilyNames(Locale.ROOT));
      Font[] all = env.getAllFonts();
      for (String family : new String[]{"Delta Letter","Orbit Text","Orbit Mono"}) {
        check(families.contains(family));
        check(Arrays.stream(all).anyMatch(f -> family.equals(f.getFontName(Locale.ROOT))));
        Font font = new Font(family.toUpperCase(Locale.ROOT), Font.PLAIN, 16);
        check(font.getFamily(Locale.ROOT).equals(family));
        check(font.getNumGlyphs() == 2 && font.canDisplay('A') && !font.canDisplay('B'));
        check(!env.registerFont(Font.createFont(Font.TRUETYPE_FONT,single)));
      }
      System.out.println("fontpath|truetype|collection|family|glyphs|conflict");
    } finally {
      ignored.delete();
      collection.delete();
      single.delete();
      folder.delete();
    }
  }
}
