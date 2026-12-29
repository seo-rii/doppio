package sun.font;

import java.awt.Font;
import java.awt.FontFormatException;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;

/** Headless font selection independent of X11, host paths and fontconfig. */
public final class DoppioFontManager implements FontManager {
  public static final DoppioFontManager INSTANCE = new DoppioFontManager();
  private static final String[] LOGICAL = {"Dialog", "DialogInput", "SansSerif", "Serif", "Monospaced"};
  private static final String[] FAMILIES = {"DejaVu Sans", "DejaVu Serif", "DejaVu Sans Mono"};
  private static final String[] STYLES = {"plain", "bold", "italic", "bolditalic"};
  private final Map<String, ByteBuffer> widths = new HashMap<>();
  private final Map<String, File> files = new HashMap<>();
  private final Map<String, Font2D> faces = new HashMap<>();
  private final Map<String, Font2D> registered = new HashMap<>();

  private DoppioFontManager() {}

  private static String lower(String text) {
    return text.toLowerCase(Locale.ROOT);
  }

  // The SDK reader needs random access for lazy cmap, metrics and contours.
  // Materialize each packaged face once in the guest's own temporary area.
  private File materialize(String resource) throws IOException {
    File file = files.get(resource);
    if (file != null) return file;
    try (InputStream input = DoppioFontManager.class.getResourceAsStream("/fonts/" + resource)) {
      if (input == null) throw new IOException("Missing bundled face " + resource);
      file = File.createTempFile("doppio-face-", ".ttf");
      file.deleteOnExit();
      try (FileOutputStream output = new FileOutputStream(file)) {
        byte[] block = new byte[16384];
        for (int n; (n = input.read(block)) != -1;) output.write(block, 0, n);
      }
    }
    files.put(resource, file);
    return file;
  }

  // Only faces created from our own resources can use the companion
  // tables. User-supplied fonts with matching names may have different glyphs.
  private static class PackagedFace extends TrueTypeFont {
    final String resource;
    PackagedFace(String path, String resource) throws FontFormatException {
      super(path, null, 0, true);
      this.resource = resource;
    }
  }

  synchronized ByteBuffer deviceMetrics(TrueTypeFont face) {
    // Without a TrueType font program the reference scaler uses unhinted
    // advances even if the face contains a device table.
    if (!(face instanceof PackagedFace))
      return face.getTableSize(0x6670676d) == 0 ? null : face.getTableBuffer(0x68646d78); // fpgm, hdmx
    String name = ((PackagedFace)face).resource.replace(".ttf", ".hdmx");
    ByteBuffer data = widths.get(name);
    if (data != null) return data;
    try (InputStream input = DoppioFontManager.class.getResourceAsStream("/fonts/" + name)) {
      if (input == null) throw new IOException("Missing device metrics " + name);
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      byte[] block = new byte[16384];
      for (int n; (n = input.read(block)) != -1;) bytes.write(block, 0, n);
      data = ByteBuffer.wrap(bytes.toByteArray()).asReadOnlyBuffer();
      widths.put(name, data);
      return data;
    } catch (IOException unavailable) {
      throw new InternalError("Cannot open packaged font metrics " + name, unavailable);
    }
  }

  private static final class LogicalFace extends PackagedFace {
    final String logicalFamily;
    LogicalFace(String path, String resource, String family, int style) throws FontFormatException {
      super(path, resource);
      this.logicalFamily = family;
      this.style = style;
    }
    public String getFamilyName(Locale locale) { return logicalFamily; }
    public String getFontName(Locale locale) { return logicalFamily + "." + STYLES[style]; }
    public String getPostscriptName() { return getFontName(Locale.ROOT); }
  }

  static boolean syntheticItalic(TrueTypeFont face, int requested) {
    // Logical names advertise their requested style even though the
    // bundled font files provide only the two upright weights.
    return (requested & Font.ITALIC) != 0 && (face instanceof LogicalFace || (face.getStyle() & Font.ITALIC) == 0);
  }

  private Font2D face(String family, int style, int physical, boolean logical) {
    String key = family + "/" + style;
    Font2D value = faces.get(key);
    if (value == null) {
      String name = FAMILIES[physical].replace(" ", "") + ((style & Font.BOLD) == 0 ? "" : "-Bold") + ".ttf";
      try {
        String path = materialize(name).getPath();
        value = logical ? new LogicalFace(path, name, family, style) : new PackagedFace(path, name);
      } catch (IOException | FontFormatException unavailable) {
        throw new InternalError("Cannot open packaged font " + name, unavailable);
      }
      faces.put(key, value);
    }
    return value;
  }

  public synchronized Font2D findFont2D(String name, int style, int fallback) {
    String requested = lower(name);
    if (requested.equals("default")) requested = "dialog";
    for (String family : LOGICAL) {
      String prefix = lower(family);
      if (requested.startsWith(prefix + ".")) {
        String suffix = requested.substring(prefix.length() + 1);
        for (int i = 0; i < STYLES.length; i++) {
          if (suffix.equals(STYLES[i])) {
            requested = prefix;
            style |= i;
          }
        }
      }
      if (requested.equals(prefix)) {
        int physical = family.equals("Serif") ? 1 : family.equals("Monospaced") || family.equals("DialogInput") ? 2 : 0;
        return face(family, style, physical, true);
      }
    }
    for (int i = 0; i < FAMILIES.length; i++) {
      String family = FAMILIES[i];
      if (requested.equals(lower(family))) return face(family, style, i, false);
      if (requested.equals(lower(family) + " bold")) return face(family, style | Font.BOLD, i, false);
    }
    Font2D added = registered.get(requested);
    if (added != null) return added;
    if (fallback == NO_FALLBACK) return null;
    if (fallback == PHYSICAL_FALLBACK) return face(FAMILIES[0], style, 0, false);
    return face("Dialog", style, 0, true);
  }

  public Font2D createFont2D(File source, int format, boolean temporary, CreatedFontTracker tracker)
      throws FontFormatException {
    if (format != Font.TRUETYPE_FONT) throw new FontFormatException("Headless reader requires OpenType or TrueType");
    if (temporary) source.deleteOnExit();
    return new TrueTypeFont(source.getPath(), null, 0, true);
  }

  public synchronized boolean registerFont(Font font) {
    FontAccess access = FontAccess.getFontAccess();
    if (!access.isCreatedFont(font)) return false;
    Font2D face = access.getFont2D(font);
    String family = lower(face.getFamilyName(Locale.ROOT)), name = lower(face.getFontName(Locale.ROOT));
    for (String builtin : LOGICAL) if (lower(builtin).equals(family)) return false;
    for (String builtin : FAMILIES) if (lower(builtin).equals(family)) return false;
    registered.put(family, face);
    registered.put(name, face);
    return true;
  }

  public synchronized void deRegisterBadFont(Font2D font) {
    registered.values().removeIf(value -> value == font);
    faces.values().removeIf(value -> value == font);
  }

  public synchronized String[] families(Locale locale) {
    if (locale == null) throw new NullPointerException("locale");
    TreeSet<String> names = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
    names.addAll(Arrays.asList(LOGICAL));
    names.addAll(Arrays.asList(FAMILIES));
    for (Font2D face : registered.values()) names.add(face.getFamilyName(locale));
    return names.toArray(new String[names.size()]);
  }

  public synchronized Font[] fonts() {
    TreeSet<String> names = new TreeSet<>();
    for (String family : LOGICAL) for (String style : STYLES) names.add(family + "." + style);
    for (String family : FAMILIES) {
      names.add(family);
      names.add(family + " Bold");
    }
    for (Font2D face : registered.values()) names.add(face.getFontName(Locale.ROOT));
    ArrayList<Font> result = new ArrayList<>();
    for (String name : names) result.add(new Font(name, Font.PLAIN, 1));
    return result.toArray(new Font[result.size()]);
  }

  public Font2DHandle getNewComposite(String family, int style, Font2DHandle current) {
    return findFont2D(family == null ? current.font2D.getFamilyName(Locale.ROOT) : family,
        style == -1 ? current.font2D.getStyle() : style, LOGICAL_FALLBACK).handle;
  }

  // Each logical family has one physical face per weight. There is no
  // per-AppContext composite fallback list to reorder in this provider.
  public boolean usingPerAppContextComposites() { return false; }
  public void preferLocaleFonts() {}
  public void preferProportionalFonts() {}
}
