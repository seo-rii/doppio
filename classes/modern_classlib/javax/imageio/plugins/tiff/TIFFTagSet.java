package javax.imageio.plugins.tiff;

import java.util.Collections;
import java.util.List;
import java.util.SortedSet;
import java.util.TreeMap;

public class TIFFTagSet {
    private final TreeMap<Integer, TIFFTag> numbers = new TreeMap<>();
    private final TreeMap<String, TIFFTag> names = new TreeMap<>();

    public TIFFTagSet(List<TIFFTag> tags) {
        if (tags == null) throw new IllegalArgumentException();
        for (Object item : tags) {
            if (!(item instanceof TIFFTag)) throw new IllegalArgumentException();
            TIFFTag tag = (TIFFTag) item;
            numbers.put(tag.getNumber(), tag);
            names.put(tag.getName(), tag);
        }
    }

    public TIFFTag getTag(int number) { return numbers.get(number); }

    public TIFFTag getTag(String name) {
        if (name == null) throw new IllegalArgumentException();
        return names.get(name);
    }

    public SortedSet<Integer> getTagNumbers() {
        return Collections.unmodifiableSortedSet(numbers.navigableKeySet());
    }

    public SortedSet<String> getTagNames() {
        return Collections.unmodifiableSortedSet(names.navigableKeySet());
    }
}
