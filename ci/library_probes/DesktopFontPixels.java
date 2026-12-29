package classes.modern_test;

import java.awt.*;
import java.awt.font.FontRenderContext;
import java.awt.font.GlyphVector;
import java.awt.font.TextLayout;
import java.awt.geom.AffineTransform;
import java.awt.geom.Point2D;
import java.awt.image.BufferedImage;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.Base64;
import java.util.function.Consumer;
import javax.swing.JLabel;

/** Emit every ARGB byte. The external driver compares independent VM runs. */
public final class DesktopFontPixels {
  static final int WIDTH = 64, HEIGHT = 32;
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
  }
}
