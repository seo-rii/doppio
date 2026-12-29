package classes.modern_test;

import java.awt.AlphaComposite;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.awt.FontMetrics;
import java.awt.GraphicsEnvironment;
import java.awt.Toolkit;
import java.awt.font.FontRenderContext;
import java.awt.font.GlyphVector;
import java.awt.geom.AffineTransform;
import java.awt.geom.Rectangle2D;
import javax.swing.JComponent;
import java.awt.FontFormatException;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.TreeMap;

public class DesktopFonts {
  static void check(boolean ok) { if (!ok) throw new AssertionError(); }

  // Two tiny original TrueType faces. Each has .notdef plus a triangular A.
  static int face(ByteBuffer image, String family) {
    Map<String, byte[]> tables = new TreeMap<>();
    tables.put("head", ByteBuffer.allocate(54).putInt(0x10000).putInt(0x10000).putInt(0)
        .putInt(0x5f0f3cf5).putShort((short)3).putShort((short)1000).putShort(40,(short)400)
        .putShort(42,(short)500).array());
    tables.put("hhea", ByteBuffer.allocate(36).putInt(0x10000).putShort((short)800).putShort((short)-200)
        .putShort((short)0).putShort((short)500).putShort(34,(short)2).array());
    if (family.equals("Orbit Mono")) {
      // A small TrueType font program (set vector to Y, then back to X)
      // and grid-fitted widths for two device sizes. Unlisted sizes and
      // fractional requests must still use the design advances.
      tables.put("fpgm", new byte[]{0, 1});
      tables.put("hdmx", new byte[]{0,0,0,2,0,0,0,4, 12,7,6,7, 20,11,10,11});
    }
    tables.put("hmtx", ByteBuffer.allocate(8).putInt(500 << 16).putInt(500 << 16).array());
    tables.put("maxp", ByteBuffer.allocate(32).putInt(0x10000).putShort((short)2).putShort((short)3)
        .putShort((short)1).putShort(14,(short)1).array());
    tables.put("loca", new byte[]{0,0,0,0,0,15});
    ByteBuffer glyph = ByteBuffer.allocate(30);
    glyph.putShort((short)1).putInt(0).putShort((short)400).putShort((short)500).putShort((short)2)
        .putShort((short)0).put(new byte[]{1,1,1});
    for (int delta : new int[]{0,200,200,0,500,-500}) glyph.putShort((short)delta);
    tables.put("glyf", glyph.array());
    ByteBuffer cmap = ByteBuffer.allocate(44);
    cmap.putInt(1).putInt(0x30001).putInt(12);
    for (int code : new int[]{4,32,0,4,4,1,0,65,65535,0,65,65535,-64,1,0,0}) cmap.putShort((short)code);
    tables.put("cmap", cmap.array());
    tables.put("post", ByteBuffer.allocate(32).putInt(0x30000).array());
    ByteBuffer name = ByteBuffer.allocate(256);
    name.putShort((short)0).putShort((short)4).putShort((short)54);
    int length = 0;
    for (int id : new int[]{1,2,4,6}) {
      String text = id == 2 ? "Regular" : id == 6 ? family.replace(" ","") : family;
      byte[] encoded = text.getBytes(StandardCharsets.UTF_16BE);
      name.putShort((short)3).putShort((short)1).putShort((short)0x409).putShort((short)id)
          .putShort((short)encoded.length).putShort((short)length);
      System.arraycopy(encoded,0,name.array(),54+length,encoded.length);
      length += encoded.length;
    }
    tables.put("name", name.array());
    int start = image.position();
    image.putInt(0x10000).putShort((short)tables.size()).putShort((short)128).putShort((short)3)
        .putShort((short)(tables.size() * 16 - 128));
    int offset = start + 12 + 16 * tables.size();
    for (Map.Entry<String,byte[]> entry : tables.entrySet()) {
      byte[] data = entry.getValue();
      System.arraycopy(data,0,image.array(),offset,data.length);
      int end = (offset + data.length + 3) & ~3, sum = 0;
      for (int pos = offset; pos < end; pos += 4) sum += image.getInt(pos);
      image.put(entry.getKey().getBytes(StandardCharsets.US_ASCII)).putInt(sum).putInt(offset).putInt(data.length);
      offset = end;
    }
    image.position(offset);
    return start;
  }

  private static void close(double value, double expected) {
    if (!(Math.abs(value - expected) <= 0.01)) throw new AssertionError(value + " != " + expected);
  }

  @SuppressWarnings("deprecation")
  static void metrics(Font created) {
    Font font = created.deriveFont(20f);
    FontRenderContext frc = new FontRenderContext(null, true, true);
    FontMetrics fm = Toolkit.getDefaultToolkit().getFontMetrics(font);
    check(fm.getFont().equals(font) && fm.getAscent() == 16 && fm.getDescent() == 4);
    check(fm.charWidth('A') == 10 && fm.stringWidth("AAA") == 30);
    check(fm.charsWidth("!AA!".toCharArray(),1,2) == 20);
    close(font.getStringBounds("AAA", frc).getWidth(), 30);
    close(font.getLineMetrics("A", frc).getAscent(), 16);
    GlyphVector glyphs = font.createGlyphVector(frc, "AA");
    check(glyphs.getNumGlyphs() == 2 && glyphs.getGlyphCode(0) == 1);
    close(glyphs.getGlyphPosition(1).getX(), 10);
    close(glyphs.getGlyphMetrics(1).getAdvance(), 10);
    Rectangle2D bounds = glyphs.getGlyphOutline(1).getBounds2D();
    close(bounds.getX(), 10);
    close(bounds.getY(), -10);
    close(bounds.getWidth(), 8);
    close(bounds.getHeight(), 10);
    check(glyphs.getGlyphOutline(0).contains(4, -4) && !glyphs.getGlyphOutline(0).contains(7, -9));
    close(font.deriveFont(13f).getStringBounds("A", frc).getWidth(), 6.5);
    close(font.deriveFont(AffineTransform.getScaleInstance(2, 1)).getStringBounds("A", frc).getWidth(), 20);
    FontRenderContext scaled = new FontRenderContext(AffineTransform.getScaleInstance(2, 2), true, true);
    close(font.getStringBounds("AA", scaled).getWidth(), 20);
  }

  static void raster(Font created) {
    BufferedImage image = new BufferedImage(54, 26, BufferedImage.TYPE_INT_ARGB);
    Graphics2D g = image.createGraphics();
    try {
      Font font = created.deriveFont(20f);
      g.setFont(font);
      check(g.getFontMetrics().charWidth('A') == 10);
      g.setColor(Color.RED);
      g.drawString("A", 3, 16);
      check(image.getRGB(7, 12) == 0xffff0000 && image.getRGB(3, 7) == 0);

      Graphics2D child = (Graphics2D)g.create();
      try {
        child.translate(15, 0);
        child.clipRect(0, 0, 7, 16);
        child.setColor(Color.BLUE);
        child.drawGlyphVector(font.createGlyphVector(child.getFontRenderContext(), "A"), 3, 16);
        check(image.getRGB(20, 13) == 0xff0000ff && image.getRGB(22, 13) == 0);
      } finally { child.dispose(); }
      check(g.getColor().equals(Color.RED) && g.getClip() == null);

      g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
      check(g.getFontRenderContext().isAntiAliased());
      g.drawString("A", 31, 16);
      int partial = 0, solid = 0;
      for (int y = 0; y < 20; y++) for (int x = 28; x < 41; x++) {
        int alpha = image.getRGB(x, y) >>> 24;
        if (alpha == 255) solid++;
        else if (alpha != 0) partial++;
      }
      check(partial > 0 && solid > 0);

      g.copyArea(3, 6, 8, 10, 40, 0);
      check(image.getRGB(47, 12) == 0xffff0000);
      g.setComposite(AlphaComposite.SrcOver.derive(0.5f));
      g.setColor(Color.BLUE);
      g.fillRect(46, 11, 2, 2);
      int blend = image.getRGB(47, 12);
      check(blend >>> 24 == 255 && (blend & 255) >= 127 && (blend >>> 16 & 255) >= 127);
      g.setPaintMode();
      check(g.drawImage(image, 5, 20, 9, 25, 3, 6, 11, 16, null));
      check(image.getRGB(7, 23) == 0xffff0000);
    } finally { g.dispose(); }
    BufferedImage label = new BufferedImage(64, 24, BufferedImage.TYPE_INT_ARGB);
    Graphics2D painter = label.createGraphics();
    try {
      painter.setColor(Color.BLUE);
      painter.drawLine(3, 23, 13, 23);
      check(label.getRGB(3, 23) == 0xff0000ff && label.getRGB(13, 23) == 0xff0000ff);
      javax.swing.JLabel control = new javax.swing.JLabel("A\u00e9");
      control.setSize(60, 20);
      control.paint(painter);
      int area = 0;
      for (int y = 0; y < 20; y++) for (int x = 0; x < 60; x++)
        if ((label.getRGB(x, y) >>> 24) != 0) area++;
      check(area > 0 && area < 500);
    } finally { painter.dispose(); }
    System.out.println("raster|metrics|triangle|clip|antialias|copy|blend|swing");
  }

  static final class FieldUI extends javax.swing.plaf.basic.BasicTextFieldUI {
    java.awt.Rectangle visible() { return getVisibleEditorRect(); }
  }

  static void editing(Font created) {
    javax.swing.JTextField input = new javax.swing.JTextField("AAA");
    input.setFont(created.deriveFont(20f));
    input.setSize(90, 34);
    Object old = javax.swing.UIManager.put("Caret.width", 2);
    try {
      FieldUI ui = new FieldUI();
      input.setUI(ui);
      java.awt.Insets insets = input.getInsets();
      int border = insets.left + insets.right;
      int minimum = ui.getMinimumSize(input).width;
      check(ui.getPreferredSize(input).width == border + 32);
      check(ui.visible().width == 90 - border - 2);
      input.putClientProperty("caretWidth", 5);
      check(ui.getMinimumSize(input).width == minimum + 3);
      check(ui.getPreferredSize(input).width == border + 35);
      check(ui.visible().width == 90 - border - 5);
      input.putClientProperty("caretWidth", -1);
      check(ui.getPreferredSize(input).width == border + 35);
      input.putClientProperty("caretWidth", 0);
      check(ui.getPreferredSize(input).width == border + 30);
      FieldUI installed = new FieldUI();
      input.setUI(installed);
      check(installed.visible().width == 90 - border);
    } finally {
      javax.swing.UIManager.put("Caret.width", old);
    }
    System.out.println("editing|advance|caret|insets|viewport");
  }

  static void logical() {
    GraphicsEnvironment ge = GraphicsEnvironment.getLocalGraphicsEnvironment();
    java.util.List<String> names = java.util.Arrays.asList(ge.getAvailableFontFamilyNames());
    JComponent control = new JComponent() {};
    for (String name : new String[]{"Dialog", "DialogInput", "Monospaced", "SansSerif", "Serif"}) {
      check(names.contains(name));
      Font font = new Font(name, Font.PLAIN, 12);
      FontMetrics fm = control.getFontMetrics(font);
      check(font.getFamily().equals(name) && font.canDisplay('A'));
      check(fm.getAscent() > 0 && fm.getDescent() > 0 && fm.getHeight() >= fm.getAscent() + fm.getDescent());
      check(fm.stringWidth("AAA") == 3 * fm.charWidth('A'));
      check(fm.getWidths()['A'] == fm.charWidth('A'));
      if (name.equals("Monospaced")) check(fm.charWidth('W') == fm.charWidth('i'));
      if (name.equals("SansSerif")) check(fm.charWidth('W') > fm.charWidth('i'));
      GlyphVector vector = font.createGlyphVector(fm.getFontRenderContext(), "A\u00e9");
      check(vector.getGlyphOutline(0).getBounds2D().getWidth() > 0);
      check(vector.getGlyphOutline(1).getBounds2D().getHeight() > 0);
      check(!vector.getPixelBounds(fm.getFontRenderContext(), 0, 0).isEmpty());
    }
    Font plain = new Font("Dialog", Font.PLAIN, 24);
    FontRenderContext frc = new FontRenderContext(null, true, true);
    double upright = plain.createGlyphVector(frc, "|").getVisualBounds().getWidth();
    GlyphVector spaced = plain.createGlyphVector(frc, "a A");
    java.awt.Rectangle gap = spaced.getGlyphPixelBounds(1, frc, 3, -4);
    check(gap.isEmpty() && gap.x == Math.round(spaced.getGlyphPosition(1).getX() + 3) && gap.y == -4);
    check(plain.deriveFont(Font.ITALIC).createGlyphVector(frc, "|").getVisualBounds().getWidth() > upright);
    check(new Font("Doppio unknown family", Font.PLAIN, 11).getFamily().equals("Dialog"));
    check(ge.getAllFonts().length >= 5);
    check(!ge.registerFont(new Font("Dialog", Font.PLAIN, 12)));
    System.out.println("logical|families|metrics|monospaced|outlines");
  }

  static void typography() {
    Font f = new Font(Font.DIALOG, Font.PLAIN, 24);
    FontRenderContext frc = new FontRenderContext(null, true, true);
    java.awt.font.TextLayout run = new java.awt.font.TextLayout("ABC !", f, frc);
    check(run.getBounds().getWidth() > 0 && run.getAscent() > 0);
    close(run.getAdvance(), f.getStringBounds("ABC !", frc).getWidth());
    close(f.getStringBounds("e\u0301", frc).getWidth(), f.getStringBounds("\u00e9", frc).getWidth());
    char[] abc = "_abc_".toCharArray();
    GlyphVector reversed = f.layoutGlyphVector(frc, abc, 1, 4, Font.LAYOUT_RIGHT_TO_LEFT);
    check(reversed.getNumGlyphs() == 3 && reversed.getGlyphCharIndex(0) == 2 && reversed.getGlyphCharIndex(2) == 0);
    char[] arabic = "\u0641\u0643\u0631".toCharArray();
    GlyphVector connected = f.layoutGlyphVector(frc, arabic, 0, 3, Font.LAYOUT_RIGHT_TO_LEFT);
    check(connected.getGlyphCharIndex(0) == 2);
    check(connected.getGlyphCode(0) != f.createGlyphVector(frc, arabic).getGlyphCode(2));
    Font kerned = f.deriveFont(java.util.Map.of(
        java.awt.font.TextAttribute.KERNING, java.awt.font.TextAttribute.KERNING_ON,
        java.awt.font.TextAttribute.LIGATURES, java.awt.font.TextAttribute.LIGATURES_ON));
    check(kerned.getStringBounds("AV", frc).getWidth() < f.getStringBounds("AV", frc).getWidth());
    GlyphVector lig = kerned.layoutGlyphVector(frc, "office".toCharArray(), 0, 6, 0);
    check(lig.getNumGlyphs() < 6 && lig.getGlyphCharIndex(lig.getNumGlyphs() - 1) == 5);
    System.out.println("layout|nfc|rtl|arabic|kerning|ligatures");
  }

  public static void main(String[] args) throws Exception {
    check(!Font.textRequiresLayout("text".toCharArray(),0,4));
    check(Font.textRequiresLayout("e\u0301".toCharArray(),1,2));
    check(!Font.textRequiresLayout("e\u0301".toCharArray(),0,1));
    check(Font.textRequiresLayout("\u0627".toCharArray(),0,1));
    try { Font.textRequiresLayout(new char[1],0,2); throw new AssertionError(); }
    catch (ArrayIndexOutOfBoundsException expected) {}
    try { Font.textRequiresLayout(null,0,0); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    System.out.println("layout|ranges|bounds");
    ByteBuffer bytes = ByteBuffer.allocate(2048);
    bytes.putInt(0x74746366).putInt(0x10000).putInt(2).position(20);
    bytes.putInt(12, face(bytes,"Orbit Sans"));
    bytes.putInt(16, face(bytes,"Orbit Mono"));
    byte[] body = java.util.Arrays.copyOf(bytes.array(),bytes.position());
    File file = new File("probe.ttc");
    try {
      try (FileOutputStream out = new FileOutputStream(file)) { out.write(body); }
      for (Font[] fonts : new Font[][]{Font.createFonts(file),Font.createFonts(new ByteArrayInputStream(body))}) {
        check(fonts.length == 2);
        check(fonts[0].getName().equals("Orbit Sans") && fonts[1].getFamily().equals("Orbit Mono"));
        check(fonts[1].getPSName().equals("OrbitMono") && fonts[0].getNumGlyphs() == 2);
        check(fonts[1].getSize() == 1 && fonts[0].getStyle() == Font.PLAIN);
        FontRenderContext grid = new FontRenderContext(null, false, false);
        check(fonts[1].deriveFont(12f).getStringBounds("AA", grid).getWidth() == 14);
        check(fonts[1].deriveFont(20f).getStringBounds("AA", grid).getWidth() == 22);
        check(fonts[1].deriveFont(22f).getStringBounds("AA", grid).getWidth() == 22);
        close(fonts[1].deriveFont(20f).getStringBounds("AA", new FontRenderContext(null, true, true)).getWidth(), 20);
        check(fonts[1].canDisplay('A') && !fonts[1].canDisplay('B'));
      }
      Font first = Font.createFont(Font.TRUETYPE_FONT, file);
      metrics(first);
      raster(first);
      editing(first);
      metrics(Font.createFont(Font.TRUETYPE_FONT, new ByteArrayInputStream(body)));
      check(GraphicsEnvironment.getLocalGraphicsEnvironment().registerFont(first));
      check(new Font("Orbit Sans", Font.PLAIN, 20).canDisplay('A'));
      check(!new Font("Orbit Sans", Font.PLAIN, 20).canDisplay('B'));
    } finally { file.delete(); }
    try { Font.createFonts(new ByteArrayInputStream(new byte[32])); throw new AssertionError(); }
    catch (FontFormatException expected) {}
    System.out.println("opentype|collection|file|stream|cmap|invalid");
    System.out.println("strike|advance|hdmx|line|glyph|bounds|transform|register");
    logical();
    typography();
  }
}
