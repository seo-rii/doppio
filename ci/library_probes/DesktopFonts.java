package classes.modern_test;

import java.awt.Font;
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
    image.putInt(0x10000).putShort((short)tables.size()).putShort((short)128).putShort((short)3).putShort((short)16);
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
        check(fonts[1].canDisplay('A') && !fonts[1].canDisplay('B'));
      }
    } finally { file.delete(); }
    try { Font.createFonts(new ByteArrayInputStream(new byte[32])); throw new AssertionError(); }
    catch (FontFormatException expected) {}
    System.out.println("opentype|collection|file|stream|cmap|invalid");
  }
}
