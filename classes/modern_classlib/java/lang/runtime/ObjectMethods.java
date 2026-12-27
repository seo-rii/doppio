package java.lang.runtime;

import java.lang.invoke.*;
import java.util.Objects;

/** Record object-method linkage by component handles. */
public final class ObjectMethods {
    private ObjectMethods() {}

    public static Object bootstrap(MethodHandles.Lookup lookup, String name, TypeDescriptor descriptor,
            Class<?> owner, String names, MethodHandle... getters) throws Throwable {
        Objects.requireNonNull(lookup);
        Objects.requireNonNull(names);
        Objects.requireNonNull(owner);
        MethodType type;
        if ("equals".equals(name)) type = MethodType.methodType(boolean.class, owner, Object.class);
        else if ("hashCode".equals(name)) type = MethodType.methodType(int.class, owner);
        else if ("toString".equals(name)) type = MethodType.methodType(String.class, owner);
        else throw new IllegalArgumentException(name);

        Object request = Objects.requireNonNull(descriptor);
        boolean dynamic = request == MethodHandle.class;
        if (!dynamic && !type.equals(request)) throw new IllegalArgumentException("Unexpected descriptor");
        String[] labels = names.isEmpty() ? new String[0] : names.split(";");
        if (name.equals("toString") && labels.length != getters.length) {
            throw new IllegalArgumentException("Mismatched component count");
        }
        MethodHandle[] accessors = getters.clone();
        for (MethodHandle handle : accessors) {
            MethodType accessor = handle.type();
            if (accessor.parameterCount() != 1 || accessor.parameterType(0) != owner ||
                    accessor.returnType() == void.class) throw new IllegalArgumentException("Bad component accessor");
        }
        Components data = new Components(owner, labels, accessors);
        MethodHandle target = MethodHandles.publicLookup().findVirtual(Components.class, name,
            type.changeParameterType(0, Object.class)).bindTo(data).asType(type);
        return dynamic ? target : new ConstantCallSite(target);
    }

    public static final class Components {
        private final Class<?> owner;
        private final String[] labels;
        private final MethodHandle[] getters;

        Components(Class<?> owner, String[] labels, MethodHandle[] getters) {
            this.owner = owner;
            this.labels = labels;
            this.getters = getters;
        }

        public boolean equals(Object self, Object other) throws Throwable {
            if (self == other) return true;
            if (!owner.isInstance(other)) return false;
            for (int i = getters.length - 1; i >= 0; i--) {
                MethodHandle get = getters[i];
                if (!Objects.equals(get.invokeWithArguments(self), get.invokeWithArguments(other))) return false;
            }
            return true;
        }

        public int hashCode(Object self) throws Throwable {
            int hash = 0;
            for (MethodHandle get : getters) hash = 31 * hash + Objects.hashCode(get.invokeWithArguments(self));
            return hash;
        }

        public String toString(Object self) throws Throwable {
            StringBuilder text = new StringBuilder(owner.getSimpleName()).append('[');
            for (int i = 0; i < getters.length; i++) {
                if (i != 0) text.append(", ");
                text.append(labels[i]).append('=').append(getters[i].invokeWithArguments(self));
            }
            return text.append(']').toString();
        }
    }
}
