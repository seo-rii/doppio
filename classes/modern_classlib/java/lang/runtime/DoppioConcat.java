package java.lang.runtime;

import java.lang.invoke.*;

/** Bind the public concatenation operation using ordinary public lookup. */
public final class DoppioConcat {
    private DoppioConcat() {}

    public static MethodHandle target(String[] literals, MethodType type) throws ReflectiveOperationException {
        MethodHandle join = MethodHandles.publicLookup().findStatic(DoppioConcat.class, "join",
            MethodType.methodType(String.class, String[].class, Object[].class));
        return join.bindTo(literals).asCollector(Object[].class, type.parameterCount()).asType(type);
    }

    public static String join(String[] literals, Object[] values) {
        StringBuilder out = new StringBuilder(literals[0]);
        for (int i = 0; i < values.length; i++) out.append(values[i]).append(literals[i + 1]);
        return out.toString();
    }
}
