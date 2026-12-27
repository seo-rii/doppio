import java.io.PrintWriter;
import java.lang.Character.UnicodeBlock;
import java.lang.Character.UnicodeScript;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.function.IntFunction;

/** Extract the block and script profiles on the two locked JDKs. */
public final class UnicodeSubsetsSnapshot {
  private static final PrintWriter out = new PrintWriter(System.out);

  private static <T> void extract(Class<T> owner, String table, IntFunction<T> lookup,
      Function<String, T> resolve) throws Exception {
    out.println(owner.getSimpleName());
    Map<T, Integer> index = new IdentityHashMap<>();
    for (Field field : owner.getDeclaredFields()) {
      if (field.getType() != owner || !Modifier.isPublic(field.getModifiers())) continue;
      T value = owner.cast(field.get(null));
      if (value instanceof Enum<?> e && e.ordinal() != index.size()) throw new AssertionError(field);
      if (!value.toString().equals(field.getName()) || index.put(value, index.size()) != null)
        throw new AssertionError(field);
      out.println("F\t" + field.getName());
    }
    // The JDK exposes resolution but no public enumeration of accepted aliases.
    Field aliases = owner.getDeclaredField(table);
    aliases.setAccessible(true);
    Map<String, Integer> pairs = new TreeMap<>();
    for (var entry : ((Map<?, ?>)aliases.get(null)).entrySet()) {
      String key = (String)entry.getKey();
      Object value = entry.getValue();
      if (resolve.apply(key) != value || !index.containsKey(value)) throw new AssertionError(key);
      if (!key.equals(value.toString())) pairs.put(key,index.get(value));
    }
    pairs.forEach((key, position) -> out.println("A\t" + key + "\t" + position));
    T previous = null;
    for (int cp = 0; cp <= Character.MAX_CODE_POINT; cp++) {
      T current = lookup.apply(cp);
      if (cp == 0 || previous != current) {
        out.println("R\t" + cp + "\t" + (current == null ? -1 : index.get(current)));
        previous = current;
      }
    }
  }

  public static void main(String[] args) throws Exception {
    extract(UnicodeBlock.class, "map", UnicodeBlock::of, UnicodeBlock::forName);
    extract(UnicodeScript.class, "aliases", UnicodeScript::of, UnicodeScript::forName);
    out.flush();
  }
}
