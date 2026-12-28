import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Comparator;
import javax.imageio.plugins.tiff.*;

/** Regenerate TIFF data from public constants and tag descriptors on the pinned reference JDK. */
public final class TiffTagTables {
    private static String literal(Object value) {
        if (value instanceof Integer) return value.toString();
        return "\"" + value.toString().replace("\\", "\\\\").replace("\"", "\\\"")
                .replace("\0", "\\0").replace("\n", "\\n").replace("\r", "\\r") + "\"";
    }

    public static void main(String[] args) throws Exception {
        Path output = Path.of("classes/modern_classlib/javax/imageio/plugins/tiff");
        for (TIFFTagSet set : new TIFFTagSet[] {
                BaselineTIFFTagSet.getInstance(), ExifGPSTagSet.getInstance(),
                ExifInteroperabilityTagSet.getInstance(), ExifParentTIFFTagSet.getInstance(),
                ExifTIFFTagSet.getInstance(), FaxTIFFTagSet.getInstance(), GeoTIFFTagSet.getInstance()}) {
            String name = set.getClass().getSimpleName();
            StringBuilder code = new StringBuilder(
                    "// Generated from public TIFF metadata by ci/TiffTagTables.java.\n" +
                    "package javax.imageio.plugins.tiff;\n\nimport java.util.ArrayList;\n\n" +
                    "public final class " + name + " extends TIFFTagSet {\n");
            Field[] fields = set.getClass().getDeclaredFields();
            Arrays.sort(fields, Comparator.comparing(Field::getName));
            for (Field f : fields) {
                if (!java.lang.reflect.Modifier.isPublic(f.getModifiers())) continue;
                code.append("    public static final ").append(f.getType().getSimpleName())
                    .append(' ').append(f.getName()).append(" = ").append(literal(f.get(null))).append(";\n");
            }
            code.append("\n    private static final " + name + " INSTANCE = new " + name + "();\n\n" +
                    "    public static synchronized " + name + " getInstance() {\n" +
                    "        return INSTANCE;\n    }\n\n    private " + name + "() {\n" +
                    "        super(tags());\n    }\n\n" +
                    "    private static ArrayList<TIFFTag> tags() {\n" +
                    "        ArrayList<TIFFTag> tags = new ArrayList<>();\n");
            for (int codepoint : set.getTagNumbers()) {
                TIFFTag t = set.getTag(codepoint);
                String argsText = literal(t.getName()) + ", " + codepoint + ", ";
                if (t.getTagSet() == null) {
                    argsText += "0x" + Integer.toHexString(t.getDataTypes()) + ", " + t.getCount();
                } else {
                    if (t.getCount() != 1 || t.getDataTypes() != 0x2010) throw new AssertionError();
                    argsText += t.getTagSet().getClass().getSimpleName() + ".getInstance()";
                }
                if (!t.hasValueNames()) {
                    code.append("        tags.add(new TIFFTag(" + argsText + "));\n");
                } else {
                    String var = "tag" + codepoint;
                    code.append("        TIFFTag " + var + " = new TIFFTag(" + argsText + ");\n");
                    for (int key : t.getNamedValues()) {
                        code.append("        " + var + ".addValueName(" + key + ", " +
                                literal(t.getValueName(key)) + ");\n");
                    }
                    code.append("        tags.add(" + var + ");\n");
                }
            }
            code.append("        return tags;\n    }\n}\n");
            Files.writeString(output.resolve(name + ".java"), code);
        }
    }
}
