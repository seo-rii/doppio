package java.sql;

/** Shared implementation of the JDBC Statement quoting defaults. */
final class DoppioJdbc {
  private DoppioJdbc() {}

  static String enquoteLiteral(String value) {
    return "'" + value.replace("'", "''") + "'";
  }

  static String enquoteNCharLiteral(String value) {
    return "N" + enquoteLiteral(value);
  }

  static boolean isSimpleIdentifier(String name) {
    if (name.length() == 0 || name.length() > 128) return false;
    for (int i = 0; i < name.length(); i++) {
      char c = name.charAt(i);
      if (c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z') continue;
      if (i == 0 || !(c == '_' || c >= '0' && c <= '9')) return false;
    }
    return true;
  }

  static String enquoteIdentifier(String name, boolean alwaysQuote) throws SQLException {
    int length = name.length();
    if (length < 1 || length > 128) throw new SQLException("Invalid name");
    if (isSimpleIdentifier(name)) return alwaysQuote ? "\"" + name + "\"" : name;
    if (name.matches("^\".+\"$")) name = name.substring(1, length - 1);
    if (name.indexOf('"') != -1 || name.indexOf('\0') != -1) throw new SQLException("Invalid name");
    return "\"" + name + "\"";
  }
}
