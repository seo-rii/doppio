import java.io.BufferedWriter;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Objects;

/** Preserve the JDK's assigned names, including synthetic block/hexadecimal names. */
public final class UnicodeNamesSnapshot {
  public static void main(String[] args) throws Exception {
    try (var out = new BufferedWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8))) {
      String previous = null;
      int start = 0;
      for (int cp = 0; cp <= Character.MAX_CODE_POINT + 1; cp++) {
        String name = cp > Character.MAX_CODE_POINT ? null : Character.getName(cp);
        if (name != null) {
          if (name.isEmpty() || name.endsWith(" ") || name.indexOf('\t') != -1 || name.indexOf('\n') != -1)
            throw new IllegalStateException("Unencodable name at " + cp);
          String hex = Integer.toHexString(cp).toUpperCase(Locale.ROOT);
          // A trailing space denotes a name that ends with this code point in hex.
          if (name.endsWith(" " + hex)) name = name.substring(0, name.length() - hex.length());
        }
        if (!Objects.equals(previous, name)) {
          if (previous != null) {
            if (cp > start + 1 && !previous.endsWith(" "))
              throw new IllegalStateException("Duplicate literal at " + start);
            out.write(start + "\t" + (cp - start) + "\t" + previous + "\n");
          }
          start = cp;
          previous = name;
        }
      }
    }
  }
}
