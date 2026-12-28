package javax.imageio.plugins.tiff;

import java.util.ArrayList;
import java.util.List;
import javax.imageio.ImageReadParam;

public final class TIFFImageReadParam extends ImageReadParam {
    private final List<TIFFTagSet> allowed = new ArrayList<>();
    private boolean unknown;

    public TIFFImageReadParam() {
        addAllowedTagSet(BaselineTIFFTagSet.getInstance());
        addAllowedTagSet(FaxTIFFTagSet.getInstance());
        addAllowedTagSet(ExifParentTIFFTagSet.getInstance());
        addAllowedTagSet(GeoTIFFTagSet.getInstance());
    }

    public void addAllowedTagSet(TIFFTagSet set) {
        if (set == null) throw new IllegalArgumentException();
        if (!allowed.contains(set)) allowed.add(set);
    }

    public void removeAllowedTagSet(TIFFTagSet set) {
        if (set == null) throw new IllegalArgumentException();
        allowed.remove(set);
    }

    public List<TIFFTagSet> getAllowedTagSets() { return allowed; }
    public void setReadUnknownTags(boolean value) { unknown = value; }
    public boolean getReadUnknownTags() { return unknown; }
}
