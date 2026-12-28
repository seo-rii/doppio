package javax.imageio.plugins.tiff;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Objects;
import java.util.TreeMap;
import javax.imageio.metadata.IIOInvalidTreeException;
import javax.imageio.metadata.IIOMetadata;

public class TIFFDirectory implements Cloneable {
    private ArrayList<TIFFTagSet> sets;
    private TreeMap<Integer, TIFFField> fields = new TreeMap<>();
    private final TIFFTag parentTag;

    public TIFFDirectory(TIFFTagSet[] tagSets, TIFFTag parentTag) {
        sets = new ArrayList<>(Arrays.asList(tagSets));
        this.parentTag = parentTag;
    }

    public static TIFFDirectory createFromMetadata(IIOMetadata metadata) throws IIOInvalidTreeException {
        return TiffMetadata.readDirectory(metadata);
    }

    public TIFFTagSet[] getTagSets() { return sets.toArray(new TIFFTagSet[sets.size()]); }

    public void addTagSet(TIFFTagSet set) {
        if (!sets.contains(Objects.requireNonNull(set))) sets.add(set);
    }

    public void removeTagSet(TIFFTagSet set) {
        sets.remove(Objects.requireNonNull(set));
    }

    public TIFFTag getParentTag() { return parentTag; }

    public TIFFTag getTag(int number) {
        for (TIFFTagSet set : sets) {
            TIFFTag tag = set.getTag(number);
            if (tag != null) return tag;
        }
        return null;
    }

    public int getNumTIFFFields() { return fields.size(); }
    public boolean containsTIFFField(int number) { return fields.containsKey(number); }
    public TIFFField getTIFFField(int number) { return fields.get(number); }
    public void addTIFFField(TIFFField field) { fields.put(field.getTagNumber(), field); }
    public void removeTIFFField(int number) { fields.remove(number); }
    public void removeTIFFFields() { fields.clear(); }

    public TIFFField[] getTIFFFields() {
        return fields.values().toArray(new TIFFField[fields.size()]);
    }

    public IIOMetadata getAsMetadata() { return new TiffMetadata(this); }

    public TIFFDirectory clone() throws CloneNotSupportedException {
        TIFFDirectory copy = (TIFFDirectory) super.clone();
        copy.sets = new ArrayList<>(sets);
        copy.fields = new TreeMap<>();
        for (TIFFField field : fields.values()) copy.addTIFFField(field.clone());
        return copy;
    }
}
