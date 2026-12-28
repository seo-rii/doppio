package sun.util.calendar;

import java.util.Properties;

/** Supply the missing era when the bundled calendar data ends with Heisei. */
final class DoppioEraProperties {
  private DoppioEraProperties() {}

  static String getProperty(Properties properties, String key) {
    String value = properties.getProperty(key);
    if ("calendar.japanese.eras".equals(key) && value != null
        && value.trim().endsWith("name=Heisei,abbr=H,since=600220800000")) {
      return value + ";name=Reiwa,abbr=R,since=1556668800000";
    }
    return value;
  }
}
