package java.lang.invoke;

import java.util.Arrays;
import java.util.Objects;

/** Recipe constants are captured once. The resulting handle has exactly the
 * requested descriptor and boxes primitive parameters at its boundary. */
public final class StringConcatFactory {
    private StringConcatFactory() {}

    public static CallSite makeConcat(MethodHandles.Lookup caller, String name, MethodType type)
            throws StringConcatException {
        char[] arguments = new char[type.parameterCount()];
        Arrays.fill(arguments, (char)1);
        return makeConcatWithConstants(caller, name, type, new String(arguments));
    }

    public static CallSite makeConcatWithConstants(MethodHandles.Lookup caller, String name, MethodType type,
            String recipe, Object... constants) throws StringConcatException {
        Objects.requireNonNull(caller);
        Objects.requireNonNull(name);
        Objects.requireNonNull(type);
        Objects.requireNonNull(recipe);
        for (Object constant : constants) Objects.requireNonNull(constant);
        if ((caller.lookupModes() & MethodHandles.Lookup.PRIVATE) == 0) {
            throw new StringConcatException("Invalid caller: " + caller.lookupClass());
        }
        if (!type.returnType().isAssignableFrom(String.class)) {
            throw new StringConcatException("Incompatible return type " + type.returnType());
        }
        int slots = 0;
        for (Class<?> p : type.parameterArray()) slots += p == long.class || p == double.class ? 2 : 1;
        if (slots > 200) throw new StringConcatException("Too many argument slots");
        String[] literals = new String[type.parameterCount() + 1];
        StringBuilder literal = new StringBuilder();
        int args = 0, fixed = 0;
        for (int i = 0; i < recipe.length(); i++) {
            char ch = recipe.charAt(i);
            if (ch == 1) {
                if (args >= type.parameterCount()) throw new StringConcatException("Too many arguments in recipe");
                literals[args++] = literal.toString();
                literal.setLength(0);
            } else if (ch == 2) {
                if (fixed >= constants.length) throw new StringConcatException("Too many constants in recipe");
                literal.append(constants[fixed++]);
            } else {
                literal.append(ch);
            }
        }
        if (args != type.parameterCount() || fixed != constants.length) {
            throw new StringConcatException("Recipe does not match arguments and constants");
        }
        literals[args] = literal.toString();
        try {
            return new ConstantCallSite(java.lang.runtime.DoppioConcat.target(literals, type));
        } catch (ReflectiveOperationException ex) {
            throw new StringConcatException("Unable to bind recipe", ex);
        }
    }
}
