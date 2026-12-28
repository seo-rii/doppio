package java.text;

import java.util.*;
import jdk.internal.doppio.DoppioFormats;

final class DoppioDecimal {
  private DoppioDecimal() {}

  static char grouping(boolean set, char monetary, char ordinary) { return set ? monetary : ordinary; }

  static NumberFormat getCompactNumberInstance() {
    return getCompactNumberInstance(Locale.getDefault(Locale.Category.FORMAT), NumberFormat$Style.SHORT);
  }

  static NumberFormat getCompactNumberInstance(Locale locale, NumberFormat$Style style) {
    Objects.requireNonNull(style);
    String[] patterns = new String[15];
    Arrays.fill(patterns,"");
    System.arraycopy(DoppioFormats.values(locale,4+style.ordinal()),0,patterns,3,12);
    CompactNumberFormat fmt = new CompactNumberFormat("#,##0.###",DecimalFormatSymbols.getInstance(locale),patterns);
    fmt.setMaximumFractionDigits(0);
    fmt.setGroupingUsed(false);
    return fmt;
  }

  static Number validate(DecimalFormat fmt, String text, ParsePosition pos, int start,
                         boolean strict, Number parsed) {
    if (!strict || parsed == null) return parsed;
    DecimalFormatSymbols symbols = fmt.getDecimalFormatSymbols();
    int group = fmt.getGroupingSize(), digits = 0, last = -1, error = -1;
    boolean integer = true;
    for (int i = start; i < pos.getIndex() && integer; i++) {
      char c = text.charAt(i);
      if (Character.isDigit(c)) {
        if (fmt.isGroupingUsed() && group > 0 && ++digits > group) { error = i; break; }
      } else if (c == symbols.getGroupingSeparator()) {
        if (digits == 0 || last >= 0 && digits != group) { error = i; break; }
        last = i;
        digits = 0;
      } else if (c == symbols.getDecimalSeparator() || c == symbols.getMonetaryDecimalSeparator() ||
                 digits != 0) {
        if (last >= 0 && digits != group) error = i;
        integer = false;
      }
    }
    if (error < 0 && integer && last >= 0 && digits != group) error = pos.getIndex()-1;
    if (error < 0 && pos.getIndex() < text.length()) error = pos.getIndex();
    if (error < 0) return parsed;
    pos.setIndex(start);
    pos.setErrorIndex(error);
    return null;
  }
}
