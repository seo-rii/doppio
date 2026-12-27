package classes.modern_test;

import java.lang.reflect.AccessFlag;
import java.lang.reflect.AccessFlag.Location;
import java.lang.reflect.ClassFileFormatVersion;
import java.util.Set;

public final class ClassFormatHistory {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    public static void main(String[] args) throws Exception {
        int count = 0;
        int locations = 1;
        int masks = 1;
        int max = ClassFileFormatVersion.latest().ordinal();
        check(ClassFileFormatVersion.fromMajor(45) == ClassFileFormatVersion.RELEASE_1);
        check(ClassFileFormatVersion.valueOf(Runtime.Version.parse("9.0.1")) == ClassFileFormatVersion.RELEASE_9);
        for (int invalid : new int[]{44, max + 45, Integer.MIN_VALUE, Integer.MAX_VALUE}) {
            try { ClassFileFormatVersion.fromMajor(invalid); throw new AssertionError(); }
            catch (IllegalArgumentException expected) {}
        }
        for (int i = 0; i <= max; i++) {
            ClassFileFormatVersion v = ClassFileFormatVersion.valueOf("RELEASE_" + i);
            check(v.major() == Math.max(45, i + 44));
            if (i < 6) check(v.runtimeVersion() == null);
            else check(ClassFileFormatVersion.valueOf(v.runtimeVersion()) == v);
            if (i > 0) check(ClassFileFormatVersion.fromMajor(v.major()) == v);
            int[] bits = new int[Location.values().length];
            for (AccessFlag flag : AccessFlag.values()) {
                Set<Location> set = flag.locations(v);
                int present = 0;
                for (Location loc : set) {
                    present |= 1 << loc.ordinal();
                    bits[loc.ordinal()] |= flag.mask();
                }
                locations = 31 * locations + present;
                count++;
            }
            for (int mask : bits) masks = 31 * masks + mask;
        }

        Set<AccessFlag> current = AccessFlag.maskToAccessFlags(0x11, Location.METHOD);
        check(current.contains(AccessFlag.PUBLIC) && current.contains(AccessFlag.FINAL) && current.size() == 2);
        try { current.clear(); throw new AssertionError(); }
        catch (UnsupportedOperationException expected) {}
        if (max == 21) {
            check(AccessFlag.maskToAccessFlags(0x800, Location.METHOD).contains(AccessFlag.STRICT));
        } else {
            try { AccessFlag.maskToAccessFlags(0x800, Location.METHOD); throw new AssertionError(); }
            catch (IllegalArgumentException expected) {}
        }
        if (max >= 25) {
            ClassFileFormatVersion old = ClassFileFormatVersion.RELEASE_16;
            check(Location.class.getMethod("flags", ClassFileFormatVersion.class)
                .invoke(Location.METHOD, old).equals(AccessFlag.class.getMethod("maskToAccessFlags", int.class,
                    Location.class, ClassFileFormatVersion.class).invoke(null,
                    Location.class.getMethod("flagsMask", ClassFileFormatVersion.class).invoke(Location.METHOD, old),
                    Location.METHOD, old)));
        }
        System.out.println("HISTORY|major=checked|bounds=4|immutable=true|strict=checked");
        System.out.println("FLAGS|release=" + max + "|entries=" + count + "|locations=" + locations + "|masks=" + masks);
    }
}
