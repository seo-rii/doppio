package java.util.regex;

import java.util.Map;

/** Named-group conveniences for both the retained engine and user implementations. */
public interface MatchResult {
  int start();
  int start(int group);
  int end();
  int end(int group);
  String group();
  String group(int group);
  int groupCount();

  default int start(String name) { return start(index(name)); }
  default int end(String name) { return end(index(name)); }
  default String group(String name) { return group(index(name)); }

  private int index(String name) {
    Integer index = namedGroups().get(name);
    if (index == null) throw new IllegalArgumentException("No group with name <" + name + ">");
    return index;
  }

  default Map<String,Integer> namedGroups() {
    throw new UnsupportedOperationException("namedGroups()");
  }

  default boolean hasMatch() {
    throw new UnsupportedOperationException("hasMatch()");
  }
}
