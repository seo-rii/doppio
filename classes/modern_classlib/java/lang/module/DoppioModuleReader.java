package java.lang.module;

import java.io.DataInputStream;
import java.io.EOFException;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UTFDataFormatException;
import java.lang.module.ModuleDescriptor.Builder;
import java.lang.module.ModuleDescriptor.Exports;
import java.lang.module.ModuleDescriptor.Modifier;
import java.lang.module.ModuleDescriptor.Opens;
import java.lang.module.ModuleDescriptor.Requires;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.function.Supplier;

/** A single-pass reader for an individual module-info.class. The stream
 * may have subsequent data and belongs to the caller. */
final class DoppioModuleReader extends FilterInputStream {
  private final DataInputStream data = new DataInputStream(this);
  private long position;
  private byte[] tags;
  private Object[] pool;
  private int major;

  private DoppioModuleReader(InputStream source) { super(source); }

  public int read() throws IOException {
    int value = in.read();
    if (value >= 0) ++position;
    return value;
  }

  public int read(byte[] bytes, int offset, int length) throws IOException {
    int count = in.read(bytes, offset, length);
    if (count > 0) position += count;
    return count;
  }

  static ModuleDescriptor read(InputStream source, Supplier<Set<String>> packages) throws IOException {
    return new DoppioModuleReader(source).descriptor(packages);
  }

  static ModuleDescriptor read(final ByteBuffer buffer, Supplier<Set<String>> packages) {
    try {
      return read(new InputStream() {
        public int read() { return buffer.hasRemaining() ? buffer.get() & 255 : -1; }
        public int read(byte[] bytes, int offset, int length) {
          if (length == 0) return 0;
          if (!buffer.hasRemaining()) return -1;
          int count = Math.min(length, buffer.remaining());
          buffer.get(bytes, offset, count);
          return count;
        }
      }, packages);
    } catch (IOException e) {
      throw new InvalidModuleDescriptorException(e.getMessage());
    }
  }

  private static void require(boolean condition, String message) {
    if (!condition) throw new InvalidModuleDescriptorException(message);
  }

  private int u2() throws IOException { return data.readUnsignedShort(); }

  private void discard(long length) throws IOException {
    while (length > 0) {
      long count = in.skip(length);
      if (count == 0) {
        if (in.read() < 0) throw new EOFException();
        count = 1;
      }
      length -= count;
      position += count;
    }
  }

  private String utf(int index) {
    require(index > 0 && index < pool.length && tags[index] == 1, "Bad UTF-8 reference");
    return (String) pool[index];
  }

  private String ref(int tag) throws IOException {
    int index = u2();
    require(index > 0 && index < pool.length && tags[index] == tag, "Bad constant pool reference");
    String name = utf((Integer) pool[index]);
    if (tag == 19) return name;
    require(name.indexOf('.') < 0, "Invalid internal name");
    return name.replace('/', '.');
  }

  private void header() throws IOException {
    require(data.readInt() == 0xcafebabe, "Bad magic");
    int minor = u2();
    major = u2();
    require(major >= 53 && major <= 70 && (minor == 0 || minor == 65535), "Bad class version");
    pool = new Object[u2()];
    tags = new byte[pool.length];
    for (int i = 1; i < pool.length; ++i) {
      tags[i] = data.readByte();
      switch (tags[i]) {
        case 1: pool[i] = data.readUTF(); break;
        case 7: case 19: case 20: pool[i] = u2(); break;
        case 8: case 16: discard(2); break;
        case 15: discard(3); break;
        case 3: case 4: case 9: case 10: case 11: case 12: case 17: case 18: discard(4); break;
        case 5: case 6: discard(8); require(++i < pool.length, "Long at end of pool"); break;
        default: throw new InvalidModuleDescriptorException("Unknown constant pool tag");
      }
    }
    require(u2() == 0x8000 && ref(7).equals("module-info") && u2() == 0 &&
            u2() == 0 && u2() == 0 && u2() == 0, "Not a module descriptor");
  }

  private int flags(int mask) throws IOException {
    int bits = u2();
    require((bits & ~mask) == 0, "Invalid module flags");
    return bits;
  }

  private Builder module() throws IOException {
    String name = ref(19);
    int bits = flags(0x9020);
    Set<Modifier> modifiers = new LinkedHashSet<>();
    if ((bits & 0x20) != 0) modifiers.add(Modifier.OPEN);
    if ((bits & 0x1000) != 0) modifiers.add(Modifier.SYNTHETIC);
    if ((bits & 0x8000) != 0) modifiers.add(Modifier.MANDATED);
    Builder builder = ModuleDescriptor.newModule(name, modifiers);
    int version = u2();
    if (version != 0) builder.rawVersion(utf(version));
    boolean base = false;
    for (int count = u2(); count > 0; --count) {
      String dep = ref(19);
      bits = flags(0x9060);
      if (dep.equals("java.base")) {
        require(major < 54 || (bits & 0x60) == 0, "Invalid java.base dependency");
        base = true;
      }
      Set<Requires.Modifier> required = new LinkedHashSet<>();
      if ((bits & 0x20) != 0) required.add(Requires.Modifier.TRANSITIVE);
      if ((bits & 0x40) != 0) required.add(Requires.Modifier.STATIC);
      if ((bits & 0x1000) != 0) required.add(Requires.Modifier.SYNTHETIC);
      if ((bits & 0x8000) != 0) required.add(Requires.Modifier.MANDATED);
      int compiled = u2();
      builder.requires(new Requires(required, dep, compiled == 0 ? null : utf(compiled)));
    }
    require(base != name.equals("java.base"), "Invalid dependence on java.base");
    for (int kind = 0; kind < 2; ++kind) {
      for (int count = u2(); count > 0; --count) {
        String pkg = ref(20);
        bits = flags(0x9000);
        Set<String> targets = new LinkedHashSet<>();
        for (int remaining = u2(); remaining > 0; --remaining) require(targets.add(ref(19)), "Duplicate target");
        if (kind == 0) {
          Set<Exports.Modifier> mods = new LinkedHashSet<>();
          if ((bits & 0x1000) != 0) mods.add(Exports.Modifier.SYNTHETIC);
          if ((bits & 0x8000) != 0) mods.add(Exports.Modifier.MANDATED);
          if (targets.isEmpty()) builder.exports(mods, pkg);
          else builder.exports(mods, pkg, targets);
        } else {
          Set<Opens.Modifier> mods = new LinkedHashSet<>();
          if ((bits & 0x1000) != 0) mods.add(Opens.Modifier.SYNTHETIC);
          if ((bits & 0x8000) != 0) mods.add(Opens.Modifier.MANDATED);
          if (targets.isEmpty()) builder.opens(mods, pkg);
          else builder.opens(mods, pkg, targets);
        }
      }
    }
    for (int count = u2(); count > 0; --count) builder.uses(ref(7));
    for (int count = u2(); count > 0; --count) {
      String service = ref(7);
      Set<String> implementations = new LinkedHashSet<>();
      for (int size = u2(); size > 0; --size) require(implementations.add(ref(7)), "Duplicate provider");
      builder.provides(service, new ArrayList<>(implementations));
    }
    return builder;
  }

  private ModuleDescriptor descriptor(Supplier<Set<String>> supplier) throws IOException {
    Builder builder = null;
    Set<String> packages = null;
    String main = null;
    try {
      header();
      for (int count = u2(); count > 0; --count) {
        String attribute = utf(u2());
        long length = data.readInt() & 0xffffffffL, end = position + length;
        switch (attribute) {
          case "Module":
            require(builder == null, "Duplicate Module");
            builder = module();
            break;
          case "ModulePackages":
            require(packages == null, "Duplicate ModulePackages");
            packages = new LinkedHashSet<>();
            for (int n = u2(); n > 0; --n) require(packages.add(ref(20)), "Duplicate package");
            break;
          case "ModuleMainClass":
            require(main == null, "Duplicate ModuleMainClass");
            main = ref(7);
            break;
          case "Code": case "Exceptions": case "ConstantValue": case "Signature":
            throw new InvalidModuleDescriptorException("Unexpected " + attribute);
          default: discard(length);
        }
        require(position == end, "Bad attribute length");
      }
      require(builder != null, "Missing Module attribute");
      if (main != null) builder.mainClass(main);
    } catch (EOFException | UTFDataFormatException | IllegalArgumentException | IllegalStateException error) {
      throw new InvalidModuleDescriptorException(error.getMessage());
    }
    if (packages == null && supplier != null) packages = supplier.get();
    if (packages != null) builder.checkedPackages(packages);
    return builder.build();
  }
}
