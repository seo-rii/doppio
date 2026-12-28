package java.lang;

public final class DoppioCore {
  private DoppioCore() {}
  static String indexMessage(int n) { return indexMessage((long)n); }
  static String indexMessage(long n) { return "Index out of range: " + n; }
  public static long getPid() { return ProcessHandle.current().pid(); }

  static int compareTo(StringBuilder a, StringBuilder b) { return compare(a,b); }
  static int compareTo(StringBuffer a, StringBuffer b) { return compare(a,b); }
  private static int compare(CharSequence a, CharSequence b) {
    int n = a.length(), m = b.length();
    for (int i = 0; i < Math.min(n,m); i++) {
      int d = a.charAt(i) - b.charAt(i);
      if (d != 0) return d;
    }
    return n - m;
  }
}
