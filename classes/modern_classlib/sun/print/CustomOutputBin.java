package sun.print;

import java.util.ArrayList;
import java.util.List;
import javax.print.attribute.standard.OutputBin;

/** Device-defined bins form their own canonical enumeration. */
public final class CustomOutputBin extends OutputBin {
  private static final long serialVersionUID = 3018751086294120717L;
  private static final List<CustomOutputBin> bins = new ArrayList<>();
  private static final List<String> names = new ArrayList<>();
  private final String choiceName;

  private CustomOutputBin(int value, String choiceName) {
    super(value);
    this.choiceName = choiceName;
  }

  public static synchronized CustomOutputBin createOutputBin(String name, String choice) {
    for (CustomOutputBin bin : bins) {
      if (bin.getChoiceName().equals(choice) && bin.getCustomName().equals(name)) return bin;
    }
    CustomOutputBin bin = new CustomOutputBin(bins.size(), choice);
    names.add(name);
    bins.add(bin);
    return bin;
  }

  public String getChoiceName() { return choiceName; }
  public String getCustomName() {
    synchronized (CustomOutputBin.class) { return names.get(getValue() - getOffset()); }
  }
  public OutputBin[] getSuperEnumTable() { return (OutputBin[])super.getEnumValueTable(); }
  protected String[] getStringTable() {
    synchronized (CustomOutputBin.class) { return names.toArray(new String[0]); }
  }
  protected CustomOutputBin[] getEnumValueTable() {
    synchronized (CustomOutputBin.class) { return bins.toArray(new CustomOutputBin[0]); }
  }
}
