package javax.imageio.plugins.tiff;

import static javax.imageio.plugins.tiff.TIFFTag.*;

import java.util.Objects;
import javax.imageio.metadata.IIOInvalidTreeException;
import javax.imageio.metadata.IIOMetadata;
import javax.imageio.metadata.IIOMetadataNode;
import org.w3c.dom.Node;

/** TIFF native tree conversion. Tag-set names in input never trigger class loading. */
final class TiffMetadata extends IIOMetadata {
    private static final String NATIVE = "javax_imageio_tiff_image_1.0";
    private static final String STANDARD = "javax_imageio_1.0";
    private final TIFFDirectory directory;

    TiffMetadata(TIFFDirectory source) {
        super(true, NATIVE, null, null, null);
        directory = new TIFFDirectory(source.getTagSets(), source.getParentTag());
        for (TIFFField field : source.getTIFFFields()) directory.addTIFFField(field);
    }

    static TIFFDirectory readDirectory(IIOMetadata metadata) throws IIOInvalidTreeException {
        Objects.requireNonNull(metadata);
        if (metadata instanceof TiffMetadata) return ((TiffMetadata) metadata).directory;
        TiffMetadata result = new TiffMetadata(new TIFFDirectory(
                new TIFFTagSet[]{BaselineTIFFTagSet.getInstance()}, null));
        String[] formats = metadata.getMetadataFormatNames();
        if (formats != null) {
            for (String format : formats) {
                if (NATIVE.equals(format)) {
                    result.mergeTree(format, metadata.getAsTree(format));
                    return result.directory;
                }
            }
        }
        if (metadata.isStandardMetadataFormatSupported()) {
            result.mergeTree(STANDARD, metadata.getAsTree(STANDARD));
            return result.directory;
        }
        throw new IllegalArgumentException("No TIFF or standard metadata tree");
    }

    public boolean isReadOnly() { return false; }
    public void reset() { directory.removeTIFFFields(); }

    private static IIOMetadataNode child(Node root, String name) {
        IIOMetadataNode node = new IIOMetadataNode(name);
        root.appendChild(node);
        return node;
    }

    static IIOMetadataNode writeField(TIFFField field) {
        if (field.hasDirectory()) return writeIFD(field.getDirectory(), field.getTag());
        IIOMetadataNode node = new IIOMetadataNode("TIFFField");
        node.setAttribute("number", Integer.toString(field.getTagNumber()));
        node.setAttribute("name", field.getTag().getName());
        String type = "TIFF" + TIFFField.getTypeName(field.getType());
        if (field.getType() == TIFF_UNDEFINED) {
            StringBuilder text = new StringBuilder();
            for (byte value : field.getAsBytes()) {
                if (text.length() > 0) text.append(',');
                text.append(value & 255);
            }
            child(node, type).setAttribute("value", text.toString());
        } else {
            IIOMetadataNode values = child(node, type + "s");
            for (int i = 0; i < field.getCount(); i++) {
                IIOMetadataNode item = child(values, type);
                item.setAttribute("value", field.getValueAsString(i));
                if (field.isIntegral() && field.getTag().hasValueNames()) {
                    String description = field.getTag().getValueName(field.getAsInt(i));
                    if (description != null) item.setAttribute("description", description);
                }
            }
        }
        return node;
    }

    private static IIOMetadataNode writeIFD(TIFFDirectory source, TIFFTag parent) {
        IIOMetadataNode node = new IIOMetadataNode("TIFFIFD");
        if (parent != null) {
            node.setAttribute("parentTagNumber", Integer.toString(parent.getNumber()));
            node.setAttribute("parentTagName", parent.getName());
        }
        StringBuilder sets = new StringBuilder();
        for (TIFFTagSet set : source.getTagSets()) {
            if (sets.length() > 0) sets.append(',');
            sets.append(set.getClass().getName());
        }
        if (sets.length() != 0) node.setAttribute("tagSets", sets.toString());
        for (TIFFField field : source.getTIFFFields()) node.appendChild(writeField(field));
        return node;
    }

    public Node getAsTree(String format) {
        if (STANDARD.equals(format)) return getStandardTree();
        if (!NATIVE.equals(format)) throw new IllegalArgumentException();
        IIOMetadataNode root = new IIOMetadataNode(NATIVE);
        root.appendChild(writeIFD(directory, null));
        return root;
    }

    private static String attribute(Node node, String key) {
        return node.getAttributes().getNamedItem(key).getNodeValue();
    }

    static TIFFField readField(TIFFTagSet set, Node node) {
        if (node == null || !"TIFFField".equals(node.getNodeName())) throw new IllegalArgumentException();
        int number = Integer.parseInt(attribute(node, "number"));
        Node values = node.getFirstChild();
        String name = values.getNodeName();
        boolean undefined = "TIFFUndefined".equals(name);
        int type = undefined ? TIFF_UNDEFINED : TIFFField.getTypeByName(name.substring(4, name.length() - 1));
        TIFFTag tag = set == null ? null : set.getTag(number);
        if (tag == null) tag = new TIFFTag(UNKNOWN_TAG_NAME, number, 1 << type);
        if (undefined) {
            String bytes = attribute(values, "value");
            String[] parts = bytes.isEmpty() ? new String[0] : bytes.split(",");
            byte[] data = new byte[parts.length];
            for (int i = 0; i < parts.length; i++) data[i] = (byte) Integer.parseInt(parts[i]);
            return new TIFFField(tag, type, data.length, data);
        }
        int count = 0;
        for (Node p = values.getFirstChild(); p != null; p = p.getNextSibling()) count++;
        Object data = TIFFField.createArrayForType(type, count);
        int i = 0;
        for (Node p = values.getFirstChild(); p != null; p = p.getNextSibling()) {
            String v = attribute(p, "value");
            switch (type) {
                case TIFF_BYTE: case TIFF_SBYTE: ((byte[]) data)[i] = (byte) Integer.parseInt(v); break;
                case TIFF_ASCII: ((String[]) data)[i] = v; break;
                case TIFF_SHORT: ((char[]) data)[i] = (char) Integer.parseInt(v); break;
                case TIFF_IFD_POINTER: case TIFF_LONG: ((long[]) data)[i] = Long.parseLong(v); break;
                case TIFF_SLONG: ((int[]) data)[i] = Integer.parseInt(v); break;
                case TIFF_SSHORT: ((short[]) data)[i] = Short.parseShort(v); break;
                case TIFF_FLOAT: ((float[]) data)[i] = Float.parseFloat(v); break;
                case TIFF_DOUBLE: ((double[]) data)[i] = Double.parseDouble(v); break;
                case TIFF_RATIONAL: case TIFF_SRATIONAL:
                    int slash = v.indexOf('/');
                    String numerator = v.substring(0, slash);
                    String denominator = v.substring(slash + 1);
                    if (type == TIFF_RATIONAL) {
                        ((long[][]) data)[i] = new long[]{Long.parseLong(numerator), Long.parseLong(denominator)};
                    } else {
                        ((int[][]) data)[i] = new int[]{Integer.parseInt(numerator), Integer.parseInt(denominator)};
                    }
                    break;
                default: throw new IllegalArgumentException();
            }
            i++;
        }
        return new TIFFField(tag, type, count, data);
    }

    private static void mergeIFD(TIFFDirectory dest, Node ifd) throws IIOInvalidTreeException {
        if (ifd == null || !"TIFFIFD".equals(ifd.getNodeName())) throw new IIOInvalidTreeException("Missing IFD", ifd);
        Node setNames = ifd.getAttributes().getNamedItem("tagSets");
        if (setNames != null) {
            TIFFTagSet[] known = {BaselineTIFFTagSet.getInstance(), ExifGPSTagSet.getInstance(),
                    ExifInteroperabilityTagSet.getInstance(), ExifParentTIFFTagSet.getInstance(),
                    ExifTIFFTagSet.getInstance(), FaxTIFFTagSet.getInstance(), GeoTIFFTagSet.getInstance()};
            for (String name : setNames.getNodeValue().split(",")) {
                for (TIFFTagSet set : known) if (set.getClass().getName().equals(name)) dest.addTagSet(set);
            }
        }
        for (Node item = ifd.getFirstChild(); item != null; item = item.getNextSibling()) {
            if ("TIFFIFD".equals(item.getNodeName())) {
                int number = Integer.parseInt(attribute(item, "parentTagNumber"));
                TIFFTag tag = dest.getTag(number);
                if (tag == null) tag = new TIFFTag(UNKNOWN_TAG_NAME, number, 1 << TIFF_IFD_POINTER);
                TIFFTagSet[] sets = tag.getTagSet() == null ? new TIFFTagSet[0] : new TIFFTagSet[]{tag.getTagSet()};
                TIFFDirectory nested = new TIFFDirectory(sets, tag);
                mergeIFD(nested, item);
                dest.addTIFFField(new TIFFField(tag, TIFF_IFD_POINTER, 1L, nested));
            } else if ("TIFFField".equals(item.getNodeName())) {
                int number = Integer.parseInt(attribute(item, "number"));
                TIFFTagSet owner = null;
                for (TIFFTagSet set : dest.getTagSets()) {
                    if (set.getTag(number) != null) { owner = set; break; }
                }
                dest.addTIFFField(readField(owner, item));
            } else throw new IIOInvalidTreeException("Unexpected TIFF node", item);
        }
    }

    public void mergeTree(String format, Node root) throws IIOInvalidTreeException {
        if (root == null || (!NATIVE.equals(format) && !STANDARD.equals(format))) throw new IllegalArgumentException();
        if (!format.equals(root.getNodeName())) throw new IIOInvalidTreeException("Unexpected root", root);
        try {
            if (NATIVE.equals(format)) mergeIFD(directory, root.getFirstChild());
            else mergeStandard(root);
        } catch (RuntimeException ex) {
            throw new IIOInvalidTreeException("Invalid TIFF data", ex, root);
        }
    }

    private void mergeStandard(Node root) {
        TIFFTagSet set = BaselineTIFFTagSet.getInstance();
        for (Node group = root.getFirstChild(); group != null; group = group.getNextSibling()) {
            for (Node child = group.getFirstChild(); child != null; child = child.getNextSibling()) {
                String name = child.getNodeName();
                if ("NumChannels".equals(name)) {
                    directory.addTIFFField(new TIFFField(set.getTag(277), Long.parseLong(attribute(child, "value"))));
                } else if ("BitsPerSample".equals(name)) {
                    String[] parts = attribute(child, "value").trim().split(" +");
                    char[] data = new char[parts.length];
                    for (int i = 0; i < data.length; i++) data[i] = (char) Integer.parseInt(parts[i]);
                    directory.addTIFFField(new TIFFField(set.getTag(258), TIFF_SHORT, data.length, data));
                } else if ("TextEntry".equals(name) && child.getAttributes().getNamedItem("keyword") != null) {
                    TIFFTag tag = set.getTag(attribute(child, "keyword"));
                    if (tag != null && tag.isDataTypeOK(TIFF_ASCII)) {
                        directory.addTIFFField(new TIFFField(tag, TIFF_ASCII, 1, new String[]{attribute(child, "value")}));
                    }
                }
            }
        }
    }

    protected IIOMetadataNode getStandardChromaNode() {
        IIOMetadataNode group = new IIOMetadataNode("Chroma");
        TIFFField channels = directory.getTIFFField(277);
        if (channels != null) child(group, "NumChannels").setAttribute("value", channels.getValueAsString(0));
        return group;
    }

    protected IIOMetadataNode getStandardDataNode() {
        IIOMetadataNode group = new IIOMetadataNode("Data");
        TIFFField planar = directory.getTIFFField(284);
        child(group, "PlanarConfiguration").setAttribute("value",
                planar != null && planar.getAsInt(0) == 2 ? "PlaneInterleaved" : "PixelInterleaved");
        TIFFField bits = directory.getTIFFField(258);
        StringBuilder values = new StringBuilder();
        if (bits != null) {
            for (int i = 0; i < bits.getCount(); i++) {
                if (i > 0) values.append(' ');
                values.append(bits.getAsInt(i));
            }
        }
        child(group, "BitsPerSample").setAttribute("value", bits == null ? "1" : values.toString());
        return group;
    }

    protected IIOMetadataNode getStandardTextNode() {
        IIOMetadataNode text = null;
        for (TIFFField field : directory.getTIFFFields()) {
            if (field.getType() != TIFF_ASCII) continue;
            if (text == null) text = new IIOMetadataNode("Text");
            for (int i = 0; i < field.getCount(); i++) {
                IIOMetadataNode entry = child(text, "TextEntry");
                entry.setAttribute("keyword", field.getTag().getName());
                entry.setAttribute("value", field.getAsString(i));
            }
        }
        return text;
    }
}
