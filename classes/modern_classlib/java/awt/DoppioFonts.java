package java.awt;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;
import java.util.Objects;
import sun.font.FontAccess;
import sun.font.TrueTypeFont;

final class DoppioFonts {
  private DoppioFonts() {}

  static boolean textRequiresLayout(char[] text, int start, int end) {
    Objects.requireNonNull(text, "null char array");
    if (start < 0 || end > text.length)
      throw new ArrayIndexOutOfBoundsException("start < 0 or end > len");
    // Script shaping and directional controls are distinct from surrogate
    // pairs, which can need multiple glyphs without requiring reordering.
    for (int i = start; i < end; i++) {
      char c = text[i];
      if (c < 0x300 || c > 0x206f) continue;
      if (c <= 0x36f || c >= 0x590 && c <= 0x6ff || c >= 0x900 && c <= 0xe7f ||
          c >= 0xf00 && c <= 0x109f || c >= 0x1100 && c < 0x11ff ||
          c >= 0x1780 && c <= 0x17ff || c == 0x200c || c == 0x200d ||
          c >= 0x202a && c <= 0x202e || c >= 0x206a) return true;
    }
    return false;
  }

  static Font[] createFonts(File source) throws IOException, FontFormatException {
    File file = new File(source.getPath());
    if (!file.canRead()) throw new IOException("Can't read " + file);
    String path = file.getPath();
    TrueTypeFont face = new TrueTypeFont(path, null, 0, true);
    FontAccess access = FontAccess.getFontAccess();
    Font[] result = new Font[face.getFontCount()];
    for (int i = 0; i < result.length; i++) {
      if (i != 0) face = new TrueTypeFont(path, null, i, true);
      Font font = new Font(face.getFontName(Locale.getDefault()), Font.PLAIN, 1);
      access.setFont2D(font, face.handle);
      access.setCreatedFont(font);
      result[i] = font;
    }
    return result;
  }

  // The retained OpenType reader uses random access to offset tables. Keep
  // the backing file available for subsequent lazy glyph and cmap queries.
  static Font[] createFonts(InputStream input) throws IOException, FontFormatException {
    Objects.requireNonNull(input);
    File file = File.createTempFile("doppio-font-", ".ttf");
    boolean loaded = false;
    try {
      try (FileOutputStream out = new FileOutputStream(file)) {
        byte[] bytes = new byte[8192];
        for (int n; (n = input.read(bytes)) >= 0;) out.write(bytes, 0, n);
      }
      Font[] result = createFonts(file);
      file.deleteOnExit();
      loaded = true;
      return result;
    } finally {
      if (!loaded) file.delete();
    }
  }
}
