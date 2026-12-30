package classes.modern_test;

import java.awt.*;
import java.awt.font.FontRenderContext;
import java.awt.font.GlyphVector;
import java.awt.font.TextLayout;
import java.awt.geom.AffineTransform;
import java.awt.geom.Point2D;
import java.awt.geom.PathIterator;
import java.awt.image.BufferedImage;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.Base64;
import java.util.function.Consumer;
import javax.swing.JLabel;

/** Emit every ARGB byte. The external driver compares independent VM runs. */
public final class DesktopFontPixels {
  static final int WIDTH = 72, HEIGHT = 32;
  static final Font DIALOG = new Font(Font.DIALOG, Font.PLAIN, 16);
  static final Color INK = new Color(0xff1265d4, true), PAPER = new Color(0xffebd739, true);
  static final Object OFF = RenderingHints.VALUE_TEXT_ANTIALIAS_OFF;
  static final Object ON = RenderingHints.VALUE_TEXT_ANTIALIAS_ON;

  static void draw(String name, int type, Object aa, boolean fractional, Color ink, Color background,
                   Consumer<Graphics2D> work) {
    BufferedImage image = new BufferedImage(WIDTH, HEIGHT, type);
    Graphics2D g = image.createGraphics();
    int empty;
    try {
      if (background != null) {
        g.setBackground(background);
        g.clearRect(0, 0, WIDTH, HEIGHT);
      }
      empty = image.getRGB(0, 0);
      g.setFont(DIALOG);
      g.setColor(ink);
      g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, aa);
      g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, fractional
          ? RenderingHints.VALUE_FRACTIONALMETRICS_ON : RenderingHints.VALUE_FRACTIONALMETRICS_OFF);
      work.accept(g);
    } finally {
      g.dispose();
    }
    ByteBuffer bytes = ByteBuffer.allocate(WIDTH * HEIGHT * 4);
    int count = 0;
    for (int pixel : image.getRGB(0, 0, WIDTH, HEIGHT, null, 0, WIDTH)) {
      if (pixel != empty) count++;
      bytes.putInt(pixel);
    }
    if (count == 0 || count == WIDTH * HEIGHT) throw new AssertionError(name);
    System.out.println(name + "|" + Base64.getEncoder().encodeToString(bytes.array()));
  }

  static void text(String name, Object aa, boolean fractional, Consumer<Graphics2D> work) {
    draw(name, BufferedImage.TYPE_INT_ARGB, aa, fractional, Color.WHITE, null, work);
  }

  private static final Object[] HINTS = {
      OFF, ON, RenderingHints.VALUE_TEXT_ANTIALIAS_GASP,
      RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_HRGB, RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_VBGR
  };
  private static final Color GREEN = new Color(0x62d4ae);

  private static void sample(int mode, String name, Consumer<Graphics2D> work) {
    int type = mode >= 6 ? BufferedImage.TYPE_INT_RGB : BufferedImage.TYPE_INT_ARGB;
    draw(name + "-" + mode, type, HINTS[mode / 2], (mode & 1) != 0, GREEN, null, work);
  }

  private static void letters(int mode, String name, String text, String family, int style,
                              float size, float x, float y) {
    sample(mode, name, g -> {
      g.setFont(new Font(family, style, 14).deriveFont(size));
      g.drawString(text, x, y);
    });
  }

  private static void placement(int mode, String name, Consumer<Graphics2D> move) {
    sample(mode, name, g -> {
      g.setFont(DIALOG.deriveFont(15f));
      move.accept(g);
      g.drawString("gqVXa", 4.1f, 21.5f);
    });
  }

  // Cross each scene with the five antialiasing modes, each with and
  // without fractional metrics. These cases include subpixel boundaries
  // and combining sequences for which no precomposed character exists.
  private static void variations() {
    for (int mode = 0; mode < 2 * HINTS.length; mode++) {
      letters(mode, "negative", "-gWxm^", Font.DIALOG, Font.BOLD | Font.ITALIC, 17.25f, -8.65f, 19.45f);
      letters(mode, "digits", "T2-Z8", Font.SERIF, Font.BOLD, 12.6f, 0.5f, 16.49f);
      letters(mode, "symbols", "!?$@_#\\", Font.MONOSPACED, Font.ITALIC, 14.8f, -0.51f, 23.2f);
      letters(mode, "hangul-missing", "\ud55c\uae00A\uac00", Font.DIALOG, Font.PLAIN, 18, 0, 24);
      letters(mode, "supplementary", "B\ud83d\ude03Qt", Font.DIALOG, Font.PLAIN, 15.5f, 2.15f, 27);
      letters(mode, "scripts", "\u00a1\u03c0\u03a9\u0411\u0427", Font.SANS_SERIF, Font.BOLD, 15.75f, 1.25f, 19.5f);
      letters(mode, "accents", "\u00e0 Z\u030c n\u0303 j\u0302", Font.SERIF, Font.ITALIC, 16.25f, 1, 21);
      letters(mode, "anchors", "k\u0303o\u0342n", Font.DIALOG, Font.PLAIN, 17, 2, 23);
      letters(mode, "small", "0bgjtqJGgy", Font.MONOSPACED, Font.PLAIN, 8.6f, -2.4f, 7.2f);
      letters(mode, "large", "vWf", Font.SERIF, Font.ITALIC, 31.1f, -10.7f, 31.3f);
      placement(mode, "translate", g -> g.translate(-2.95, 0.6));
      placement(mode, "shear", g -> g.shear(-0.18, 0.09));
      placement(mode, "anisotropic", g -> g.scale(1.2, 0.89));
      placement(mode, "rotation", g -> g.rotate(-0.11, 10, 15));
      placement(mode, "translate-font", g ->
          g.setFont(g.getFont().deriveFont(AffineTransform.getTranslateInstance(-1.75, 0.65))));
      placement(mode, "mirror-x", g -> { g.translate(67, 0); g.scale(-1, 1); });
      placement(mode, "mirror-y", g -> { g.translate(0, 30); g.scale(1, -1); });
    }
  }

  private static void checkJamo(Font font, String input, String composed, int secondIndex) {
    FontRenderContext context = new FontRenderContext(null, true, true);
    GlyphVector expected = font.createGlyphVector(context, composed);
    GlyphVector actual = font.layoutGlyphVector(context, input.toCharArray(), 0, input.length(), Font.LAYOUT_LEFT_TO_RIGHT);
    if (actual.getNumGlyphs() != 2 || actual.getGlyphCode(0) != expected.getGlyphCode(0) ||
        actual.getGlyphCode(1) != expected.getGlyphCode(1) ||
        actual.getGlyphCharIndex(0) != 0 || actual.getGlyphCharIndex(1) != secondIndex)
      throw new AssertionError("Hangul glyphs or source indices");
  }

  private static void hangul() throws Exception {
    Font face;
    try (InputStream stream = DesktopFontPixels.class.getResourceAsStream("hangul.ttf")) {
      face = Font.createFont(Font.TRUETYPE_FONT, stream);
    }
    String syllables = "한글가나다라마바사아자차카타파하대한민국서울안녕하세요세상글꼴값힣테스트A0 !";
    if (!face.getFamily(java.util.Locale.ROOT).equals("Doppio Hangul Probe") ||
        face.canDisplayUpTo(syllables) != -1) throw new AssertionError("incomplete Hangul fixture");
    Font regular = face.deriveFont(16f);
    checkJamo(regular, "\u1112\u1161\u11ab\u1100\u1173\u11af", "한글", 3);
    checkJamo(regular, "하\u11ab글", "한글", 2);
    checkJamo(regular, "\u1100\u1161\u1102\u1161", "가나", 2);
    GlyphVector check = regular.createGlyphVector(new FontRenderContext(null, true, true), syllables);
    if (check.getNumGlyphs() != syllables.length()) throw new AssertionError("Hangul cmap");
    for (int i = 0; i < check.getNumGlyphs(); i++) {
      if (check.getGlyphCode(i) == face.getMissingGlyphCode() ||
          (syllables.charAt(i) != ' ' && check.getGlyphOutline(i).getBounds().isEmpty()))
        throw new AssertionError("missing Hangul outline at " + i);
    }
    for (int mode = 0; mode < 2 * HINTS.length; mode++) {
      sample(mode, "hangul", g -> {
        g.setFont(face.deriveFont(16f));
        g.drawString("한글 A0", 2, 23);
      });
      sample(mode, "hangul-small", g -> {
        g.setFont(face.deriveFont(11.75f));
        g.drawString("안녕하세요!", -1.5f, 14.4f);
        g.drawString("가나다라마바", 2.25f, 29.75f);
      });
      sample(mode, "hangul-transform", g -> {
        g.setFont(face.deriveFont(17f));
        g.rotate(-0.08, 5, 20);
        g.drawString("대한민국", 2.75f, 24);
      });
      sample(mode, "hangul-large", g -> {
        g.setFont(face.deriveFont(24.5f));
        g.drawString("값힣꼴", 1.2f, 25.5f);
      });
      sample(mode, "hangul-clip", g -> {
        g.clipRect(3, 3, 65, 26);
        g.setFont(face.deriveFont(13f));
        g.drawString("서울 세상", -2.75f, 11.6f);
        g.drawString("테스트", 37.75f, 27.1f);
      });
      sample(mode, "hangul-jamo", g -> {
        g.setFont(face.deriveFont(16f));
        g.drawString("\u1112\u1161\u11ab\u1100\u1173\u11af A0", 2, 23);
      });
    }
  }

  // Compare glyph metric bounds, path commands and coordinates.
  private static void outline(String name, Font font, String letters, int kind) {
    GlyphVector glyphs = font.createGlyphVector(new FontRenderContext(null, true, true), letters);
    ByteBuffer data = ByteBuffer.allocate(65536);
    int curves = 0;
    for (int i = 0; i < glyphs.getNumGlyphs(); i++) {
      PathIterator it = glyphs.getGlyphOutline(i).getPathIterator(null);
      float[] points = new float[6];
      java.awt.geom.Rectangle2D bounds = glyphs.getGlyphMetrics(i).getBounds2D();
      data.putFloat((float)bounds.getX() + 0f).putFloat((float)bounds.getY() + 0f);
      data.putFloat((float)bounds.getWidth()).putFloat((float)bounds.getHeight());
      data.putInt(it.getWindingRule());
      while (!it.isDone()) {
        int type = it.currentSegment(points);
        if (type == kind) curves++;
        data.put((byte)type);
        if (type != PathIterator.SEG_CLOSE) {
          for (int j = 0; j < Math.max(1, type) * 2; j++) data.putFloat(points[j] + 0f);
        }
        it.next();
      }
      data.put((byte)-1);
    }
    if (curves == 0) throw new AssertionError("missing curves in " + name);
    System.out.println("path-" + name + "|" + Base64.getEncoder().encodeToString(
        java.util.Arrays.copyOf(data.array(), data.position())));
  }

  private static void cubic() throws Exception {
    Font face;
    try (InputStream stream = DesktopFontPixels.class.getResourceAsStream("curves.otf")) {
      face = Font.createFont(Font.TRUETYPE_FONT, stream);
    }
    if (!face.getFamily(java.util.Locale.ROOT).equals("Doppio Cubic Probe") ||
        face.canDisplayUpTo("AOSi ") != -1) throw new AssertionError("incomplete CFF fixture");
    outline("cff", face.deriveFont(17.75f), "AOSi ", PathIterator.SEG_CUBICTO);
    outline("cff-bold", face.deriveFont(Font.BOLD, 22f), "SO", PathIterator.SEG_CUBICTO);
    outline("truetype", DIALOG.deriveFont(17.75f), "Agj ", PathIterator.SEG_QUADTO);
    for (int mode = 0; mode < 10; mode++) {
      sample(mode, "cff", g -> {
        g.setFont(face.deriveFont(17.75f));
        g.drawString("SO AiS", 4.2f, 23.5f);
      });
      sample(mode, "cff-transform", g -> {
        g.setFont(face.deriveFont(23f));
        g.rotate(-0.1, 5, 20);
        g.scale(0.95, 1.1);
        g.drawString("AOiS", 3, 23);
      });
      sample(mode, "cff-style", g -> {
        g.setFont(face.deriveFont(Font.BOLD | Font.ITALIC, 16f));
        g.drawString("SiO AS", 1.5f, 20.25f);
      });
    }
  }

  public static void main(String[] args) throws Exception {
    for (int mode = 0; mode < 4; mode++) {
      Object aa = mode < 2 ? OFF : ON;
      boolean fractional = (mode & 1) != 0;
      text("letters-" + mode, aa, fractional, g -> g.drawString("A\u00e9gj!", 3.55f, 21.6f));
      text("rotate-" + mode, aa, fractional, g -> {
        g.rotate(0.2, 4, 21);
        g.drawString("Gap", 4, 21);
      });
      text("scaled-" + mode, aa, fractional, g -> {
        g.scale(1.45, 1.2);
        g.drawString("Gap", 4, 21);
      });
    }
    for (String family : new String[]{Font.SANS_SERIF, Font.SERIF, Font.MONOSPACED}) {
      for (int style = 0; style < 4; style++) {
        Font f = new Font(family, style, 15);
        text(family + "-" + style, ON, true, g -> {
          g.setFont(f);
          g.drawString("AV\u00e9j", 3, 23);
        });
      }
    }
    text("combining", ON, true, g -> g.drawString("e\u0301l\u00e9", 3, 23));
    text("arabic", ON, true, g -> g.drawString("\u0646\u0635 \u0639\u0631\u0628\u064a", 3, 23));
    text("layout", ON, true, g -> new TextLayout("A B!", DIALOG, g.getFontRenderContext()).draw(g, 4, 22));
    text("moved-glyph", ON, true, g -> {
      GlyphVector glyphs = DIALOG.createGlyphVector(g.getFontRenderContext(), "Hello");
      glyphs.setGlyphPosition(1, new Point2D.Float(15.7f, 2.2f));
      glyphs.setGlyphTransform(1, AffineTransform.getRotateInstance(0.31));
      g.drawGlyphVector(glyphs, 3, 23);
    });
    text("other-context", ON, true, g -> {
      FontRenderContext mono = new FontRenderContext(null, false, false);
      g.drawGlyphVector(DIALOG.createGlyphVector(mono, "Hello"), 3, 23);
    });
    text("clip", ON, false, g -> {
      g.clipRect(6, 14, 21, 7);
      g.drawString("Hello", 3, 23);
    });
    text("label", OFF, false, g -> {
      JLabel label = new JLabel("Hello");
      label.setForeground(Color.WHITE);
      label.setFont(DIALOG);
      label.setSize(WIDTH, HEIGHT);
      label.paint(g);
    });
    text("external", ON, true, g -> {
      try (InputStream in = DesktopFontPixels.class.getResourceAsStream("test-face.ttf")) {
        g.setFont(Font.createFont(Font.TRUETYPE_FONT, in).deriveFont(19f));
        g.drawString("R\u00e9", 3, 24);
      } catch (Exception failure) { throw new AssertionError(failure); }
    });
    text("gradient", ON, true, g -> {
      g.setPaint(new GradientPaint(1, 1, Color.BLACK, 50, 4, Color.WHITE));
      g.drawString("Hello", 3, 23);
    });
    int key = 0;
    for (Object lcd : new Object[]{RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_HRGB,
        RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_HBGR, RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_VRGB,
        RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_VBGR}) {
      draw("lcd-" + key++, BufferedImage.TYPE_INT_RGB, lcd, false, INK, PAPER, g -> g.drawString("A\u00e9H", 3, 23));
      draw("lcd-" + key++, BufferedImage.TYPE_INT_RGB, lcd, true, Color.BLACK, Color.WHITE,
          g -> g.drawString("A\u00e9H", 3.35f, 23.6f));
    }
    for (int type : new int[]{BufferedImage.TYPE_INT_RGB, BufferedImage.TYPE_INT_ARGB,
        BufferedImage.TYPE_INT_ARGB_PRE, BufferedImage.TYPE_INT_BGR, BufferedImage.TYPE_3BYTE_BGR,
        BufferedImage.TYPE_4BYTE_ABGR, BufferedImage.TYPE_4BYTE_ABGR_PRE, BufferedImage.TYPE_BYTE_GRAY,
        BufferedImage.TYPE_USHORT_555_RGB, BufferedImage.TYPE_USHORT_565_RGB,
        BufferedImage.TYPE_USHORT_GRAY, BufferedImage.TYPE_BYTE_INDEXED}) {
      draw("alpha-" + type, type, ON, true, new Color(0xb31265d4, true), new Color(0x22ebd739, true),
          g -> g.drawString("Af", 3, 23));
    }
    draw("binary", BufferedImage.TYPE_BYTE_BINARY, OFF, false, Color.WHITE, Color.BLACK,
        g -> g.drawString("Af", 3, 23));
    text("ellipse-clip", ON, true, g -> {
      g.clip(new java.awt.geom.Ellipse2D.Float(5, 8, 32, 21));
      g.drawString("Hello", 3, 23);
    });
    text("half-point", ON, false, g -> {
      g.setFont(DIALOG.deriveFont(11.5f));
      g.drawString("Test", 3, 25);
    });
    text("font-transform", OFF, false, g -> {
      g.setFont(DIALOG.deriveFont(AffineTransform.getRotateInstance(0.2)));
      g.drawString("Gap", 6, 24);
    });
    for (int rule : new int[]{AlphaComposite.CLEAR, AlphaComposite.SRC, AlphaComposite.DST,
        AlphaComposite.SRC_OVER, AlphaComposite.DST_OVER, AlphaComposite.SRC_IN, AlphaComposite.DST_IN,
        AlphaComposite.SRC_OUT, AlphaComposite.DST_OUT, AlphaComposite.SRC_ATOP, AlphaComposite.DST_ATOP,
        AlphaComposite.XOR}) {
      draw("rule-" + rule, BufferedImage.TYPE_INT_ARGB, ON, true,
          new Color(0xb31265d4, true), new Color(0x80ff2300, true), g -> {
            // Preserve a nonempty control in the DST and CLEAR cases.
            g.setColor(Color.WHITE);
            g.fillRect(60, 0, 2, 2);
            g.setColor(new Color(0xb31265d4, true));
            g.setComposite(AlphaComposite.getInstance(rule, 0.8f));
            g.drawString("A", 2, 24);
          });
    }
    for (int contrast : new int[]{100, 180}) {
      draw("contrast-" + contrast, BufferedImage.TYPE_INT_RGB,
          RenderingHints.VALUE_TEXT_ANTIALIAS_LCD_HRGB, false, INK, PAPER, g -> {
            g.setRenderingHint(RenderingHints.KEY_TEXT_LCD_CONTRAST, contrast);
            g.drawString("A\u00e9H", 3, 23);
          });
    }
    draw("blend", BufferedImage.TYPE_INT_ARGB, ON, true, INK, PAPER, g -> {
      g.setComposite(AlphaComposite.SrcOver.derive(0.6f));
      g.drawString("Hello", 3, 23);
    });
    variations();
    hangul();
    cubic();
  }
}
