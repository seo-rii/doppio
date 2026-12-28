package classes.modern_test;

import java.util.Arrays;
import java.util.List;
import javax.imageio.metadata.IIOMetadata;
import javax.imageio.plugins.tiff.*;
import org.w3c.dom.Node;

public class TiffValues {
    private static void expect(boolean value) {
        if (!value) throw new AssertionError();
    }

    private static int checkTags(TIFFTagSet set) {
        int value = 1;
        for (int number : set.getTagNumbers()) {
            TIFFTag t = set.getTag(number);
            expect(set.getTag(t.getName()) != null);
            value = 31 * value + t.getNumber();
            value = 31 * value + t.getName().hashCode();
            value = 31 * value + t.getCount();
            value = 31 * value + t.getDataTypes();
            if (t.hasValueNames()) {
                for (int key : t.getNamedValues()) {
                    value = 31 * value + key;
                    value = 31 * value + t.getValueName(key).hashCode();
                }
            } else expect(t.getNamedValues() == null);
            if (t.getTagSet() != null) {
                expect(t.isIFDPointer());
                value = 31 * value + t.getTagSet().getClass().getName().hashCode();
            }
        }
        return value;
    }

    public static void main(String[] args) throws Exception {
        TIFFTagSet base = BaselineTIFFTagSet.getInstance();
        TIFFTagSet exif = ExifTIFFTagSet.getInstance();
        TIFFTagSet parent = ExifParentTIFFTagSet.getInstance();
        TIFFTagSet[] sets = {base, exif, parent, ExifGPSTagSet.getInstance(),
                ExifInteroperabilityTagSet.getInstance(), GeoTIFFTagSet.getInstance(), FaxTIFFTagSet.getInstance()};
        int[] sums = new int[sets.length];
        int tags = 0;
        for (int i = 0; i < sets.length; i++) {
            tags += sets[i].getTagNumbers().size();
            sums[i] = checkTags(sets[i]);
        }
        System.out.println("TABLES|" + tags + "|" + Arrays.toString(sums));
        TIFFTag t = new TIFFTag("Numbers", 16385, 0x3ffe);
        TIFFTagSet custom = new TIFFTagSet(List.of(t));
        Object[] values = {new byte[]{-1}, new String[]{"13.75"}, new char[]{65535}, new long[]{4294967295L},
                new long[][]{{9, 4}}, new byte[]{-4}, new byte[]{-10, 23}, new short[]{-9}, new int[]{-123456},
                new int[][]{{-8, 4}}, new float[]{1.5f}, new double[]{-1.25}, new long[]{80000}};
        StringBuilder summary = new StringBuilder();
        for (int i = 1; i <= 13; i++) {
            TIFFField field = new TIFFField(t, i, i == 7 ? 2 : 1, values[i - 1]);
            expect(field.getData() == values[i - 1]);
            expect(TIFFField.getTypeByName(TIFFField.getTypeName(i)) == i);
            TIFFField copy = field.clone();
            expect(copy.getData() != field.getData());
            Node node = field.getAsNativeNode();
            TIFFField parsed = TIFFField.createFromMetadataNode(custom, node);
            expect(parsed.getTag() == t && parsed.getCount() == field.getCount());
            expect(parsed.getValueAsString(0).equals(field.getValueAsString(0)));
            summary.append('|').append(i).append(':').append(TIFFTag.getSizeOfType(i))
                    .append(',').append(field.isIntegral()).append(',').append(field.getValueAsString(0))
                    .append(',').append(field.getAsInt(0)).append(',').append(field.getAsLong(0))
                    .append(',').append(field.getAsFloat(0)).append(',').append(field.getAsDouble(0));
        }
        System.out.println("FIELDS" + summary);
        TIFFField rational = new TIFFField(t, 5, 1, new long[][]{{2, 3}});
        TIFFField copy = rational.clone();
        copy.getAsRational(0)[1] = 4;
        System.out.println("CLONE|" + rational.getValueAsString(0) + "|" + copy.getValueAsString(0)
                + "|" + Arrays.toString(new TIFFField(t, 3, 2, new char[]{31, 65535}).getAsInts()));
        TIFFDirectory directory = new TIFFDirectory(new TIFFTagSet[]{base, parent}, null);
        TIFFField width = new TIFFField(base.getTag("ImageWidth"), 65536L);
        TIFFField compression = new TIFFField(base.getTag(259), 1L);
        directory.addTIFFField(compression);
        directory.addTIFFField(width);
        directory.addTIFFField(width);
        TIFFTag pointer = parent.getTag(34665);
        expect(pointer.getTagSet() == exif);
        TIFFDirectory nested = new TIFFDirectory(new TIFFTagSet[]{exif}, pointer);
        TIFFField link = new TIFFField(pointer, 13, 77L, nested);
        directory.addTIFFField(link);
        TIFFDirectory clone = directory.clone();
        expect(clone.getTIFFField(34665).getDirectory() != nested);
        expect(clone.getTIFFField(256) != width);
        String desc = compression.getAsNativeNode().getFirstChild().getFirstChild()
                .getAttributes().getNamedItem("description").getNodeValue();
        System.out.println("DIRECTORY|" + directory.getNumTIFFFields() + "|" + directory.getTIFFFields()[0].getTagNumber()
                + "|" + width.getType() + "|" + clone.getNumTIFFFields() + "|" + desc + "|" + link.getAsNativeNode().getNodeName());
        directory.removeTIFFField(34665);
        IIOMetadata metadata = directory.getAsMetadata();
        String format = metadata.getNativeMetadataFormatName();
        Node root = metadata.getAsTree(format);
        metadata.setFromTree(format, root);
        TIFFDirectory read = TIFFDirectory.createFromMetadata(metadata);
        System.out.println("METADATA|" + format + "|" + read.getNumTIFFFields() + "|" + read.getTIFFField(256).getAsLong(0));
        TIFFImageReadParam param = new TIFFImageReadParam();
        expect(!param.getReadUnknownTags());
        param.setReadUnknownTags(true);
        List<TIFFTagSet> allowed = param.getAllowedTagSets();
        param.addAllowedTagSet(base);
        param.addAllowedTagSet(custom);
        param.removeAllowedTagSet(parent);
        System.out.println("READ|" + allowed.size() + "|" + (allowed.get(0) == base)
                + "|" + allowed.contains(custom) + "|" + param.getReadUnknownTags());
        int errors = 0;
        try { new TIFFTag("T", -1, 2); } catch (IllegalArgumentException ex) { errors++; }
        try { TIFFTag.getSizeOfType(14); } catch (IllegalArgumentException ex) { errors++; }
        try { base.getTagNumbers().clear(); } catch (UnsupportedOperationException ex) { errors++; }
        try { new TIFFField(t, 4, 1, new long[]{-1}); } catch (IllegalArgumentException ex) { errors++; }
        try { new TIFFField(t, 5, 0); } catch (IllegalArgumentException ex) { errors++; }
        try { new TIFFField(t, 13, 2); } catch (IllegalArgumentException ex) { errors++; }
        try { new TIFFField(t, 3, 1, new short[1]); } catch (IllegalArgumentException ex) { errors++; }
        try { param.addAllowedTagSet(null); } catch (IllegalArgumentException ex) { errors++; }
        System.out.println("ERRORS|" + errors);
    }
}
