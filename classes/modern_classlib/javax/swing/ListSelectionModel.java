package javax.swing;

import java.util.Arrays;
import javax.swing.event.ListSelectionListener;

public interface ListSelectionModel {
  int SINGLE_SELECTION = 0;
  int SINGLE_INTERVAL_SELECTION = 1;
  int MULTIPLE_INTERVAL_SELECTION = 2;

  void setSelectionInterval(int first, int last);
  void addSelectionInterval(int first, int last);
  void removeSelectionInterval(int first, int last);
  int getMinSelectionIndex();
  int getMaxSelectionIndex();
  boolean isSelectedIndex(int index);
  int getAnchorSelectionIndex();
  void setAnchorSelectionIndex(int index);
  int getLeadSelectionIndex();
  void setLeadSelectionIndex(int index);
  void clearSelection();
  boolean isSelectionEmpty();
  void insertIndexInterval(int index, int length, boolean before);
  void removeIndexInterval(int first, int last);
  void setValueIsAdjusting(boolean adjusting);
  boolean getValueIsAdjusting();
  void setSelectionMode(int mode);
  int getSelectionMode();
  void addListSelectionListener(ListSelectionListener listener);
  void removeListSelectionListener(ListSelectionListener listener);

  default int[] getSelectedIndices() {
    int first = getMinSelectionIndex(), last = getMaxSelectionIndex();
    if (first < 0 || first > last) return new int[0];
    int[] result = new int[8];
    int count = 0;
    for (int index = first; ; index++) {
      if (isSelectedIndex(index)) {
        if (count == result.length) result = Arrays.copyOf(result, count * 2);
        result[count++] = index;
      }
      if (index == last) return Arrays.copyOf(result, count);
    }
  }

  default int getSelectedItemsCount() {
    int first = getMinSelectionIndex(), last = getMaxSelectionIndex();
    if (first < 0 || first > last) return 0;
    int count = 0;
    for (int index = first; ; index++) {
      if (isSelectedIndex(index)) count++;
      if (index == last) return count;
    }
  }
}
