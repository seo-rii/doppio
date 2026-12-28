package classes.modern_test;

import java.io.*;
import java.lang.reflect.*;
import java.util.*;
import static java.io.ObjectInputFilter.Status.*;

public class StreamFilters {
  private static int callbacks;

  private static class Parent implements Serializable {
    private static final long serialVersionUID = 1;
  }

  private static class Middle extends Parent {
    private static final long serialVersionUID = 1;
  }

  private static final class Leaf extends Middle {
    private static final long serialVersionUID = 1;
  }

  private static final class Omit extends ObjectInputStream {
    private final Class<?>[] missing;

    Omit(InputStream input, Class<?>... missing) throws IOException {
      super(input);
      this.missing = missing;
    }

    protected Class<?> resolveClass(ObjectStreamClass descriptor) throws IOException, ClassNotFoundException {
      for (Class<?> type : missing) {
        if (type.getName().equals(descriptor.getName())) throw new ClassNotFoundException(type.getName());
      }
      return super.resolveClass(descriptor);
    }
  }

  static String localTrace(Object item, Class<?>... missing) throws Exception {
    List<String> trace = new ArrayList<>();
    try (ObjectInputStream in = new Omit(bytes(item), missing)) {
      in.setObjectInputFilter(info -> { trace.add(event(info)); return UNDECIDED; });
      check(in.readObject().getClass() == item.getClass());
    }
    return String.join(",", trace);
  }

  private static final class Packet extends Parent {
    private static final long serialVersionUID = 1;
    private final int[] data = {7, 8, 9};
    private final Packet self = this;

    private void readObject(ObjectInputStream stream) throws Exception {
      callbacks++;
      stream.defaultReadObject();
    }
  }

  private static final class Redirect implements Serializable {
    private static final long serialVersionUID = 1;
    private Object readResolve() { return new long[4]; }
  }

  private static final class Substitute extends ObjectInputStream {
    Substitute(InputStream in) throws IOException {
      super(in);
      enableResolveObject(true);
    }
    protected Object resolveObject(Object value) { return new long[4]; }
  }

  private static final class Empty extends ObjectInputStream {
    Empty() throws IOException { super(); }
  }

  private static final class Handler implements InvocationHandler, Serializable {
    private static final long serialVersionUID = 1;
    public Object invoke(Object p, Method method, Object[] arguments) { return null; }
  }

  private static final class StreamFailure extends ObjectStreamException {
    StreamFailure(String text, Throwable cause) { super(text, cause); }
    StreamFailure(Throwable cause) { super(cause); }
  }

  interface Action { void run() throws Exception; }

  static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  static Exception expect(Class<? extends Exception> type, Action action) throws Exception {
    try { action.run(); }
    catch (Exception failure) {
      if (failure.getClass() == type) return failure;
      throw failure;
    }
    throw new AssertionError("missing " + type.getName());
  }

  static ByteArrayInputStream bytes(Object item) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    try (ObjectOutputStream writer = new ObjectOutputStream(out)) {
      writer.writeObject(item);
      writer.writeObject(item);
    }
    return new ByteArrayInputStream(out.toByteArray());
  }

  static Exception reject(ObjectInputStream in, ObjectInputFilter filter) throws Exception {
    try (in) {
      in.setObjectInputFilter(filter);
      return expect(InvalidClassException.class, in::readObject);
    }
  }

  static String event(ObjectInputFilter.FilterInfo info) {
    Class<?> type = info.serialClass();
    return (type == null ? "-" : type.getSimpleName()) + "/" + info.arrayLength() + "/" +
        info.depth() + "/" + info.references() + "/" + info.streamBytes();
  }

  public static void main(String[] args) throws Exception {
    Throwable reason = new IOException("source");
    InvalidClassException named = new InvalidClassException("Example", "bad", reason);
    check(named.classname.equals("Example") && named.getMessage().equals("Example; bad"));
    for (Throwable failure : Arrays.asList(named, new InvalidClassException("bad", reason),
        new InvalidObjectException("bad", reason), new StreamFailure("bad", reason), new StreamFailure(reason))) {
      check(failure.getCause() == reason);
      expect(IllegalStateException.class, () -> failure.initCause(null));
    }
    check(new StreamFailure(reason).getMessage().equals(reason.toString()));
    System.out.println("exceptions|message|cause");

    ObjectInputFilter deny = info -> REJECTED;
    ObjectInputFilter allow = info -> ALLOWED;
    check(ObjectStreamConstants.SERIAL_FILTER_PERMISSION.getName().equals("serialFilter"));
    ObjectInputStream empty = new Empty();
    check(empty.getObjectInputFilter() == null);
    empty.setObjectInputFilter(null);
    expect(IllegalStateException.class, () -> empty.setObjectInputFilter(allow));
    expect(IllegalStateException.class, () -> ObjectInputFilter.Config.setSerialFilterFactory((a,b) -> b));
    System.out.println("permission|override|factory|once");

    Packet packet = new Packet();
    List<ObjectInputFilter.FilterInfo> snapshots = new ArrayList<>();
    try (ObjectInputStream in = new ObjectInputStream(bytes(packet))) {
      in.setObjectInputFilter(info -> { snapshots.add(info); return UNDECIDED; });
      Packet copy = (Packet) in.readObject();
      check(copy.self == copy && copy.data[1] == 8 && copy == in.readObject());
      check(callbacks == 1);
    }
    List<String> trace = new ArrayList<>();
    for (ObjectInputFilter.FilterInfo snapshot : snapshots) trace.add(event(snapshot));
    System.out.println(String.join("|", trace));

    callbacks = 0;
    reject(new ObjectInputStream(bytes(packet)), deny);
    reject(new ObjectInputStream(bytes(packet)), i -> i.serialClass() == Parent.class ? REJECTED : ALLOWED);
    reject(new Omit(bytes(packet), Parent.class), i -> i.serialClass() == Parent.class ? REJECTED : ALLOWED);
    check(callbacks == 0);
    System.out.println("class|superclass|before-user-code|" + localTrace(new Middle(), Parent.class)
        + "|" + localTrace(new Leaf(), Middle.class)
        + "|" + localTrace(new Leaf(), Middle.class, Parent.class));

    for (String constraint : Arrays.asList("maxarray=2", "maxdepth=1", "maxrefs=1", "maxbytes=10"))
      reject(new ObjectInputStream(bytes(packet)), ObjectInputFilter.Config.createFilter(constraint));
    reject(new ObjectInputStream(bytes(new Object[] {"x","x"})), i -> i.serialClass() == null ? REJECTED : UNDECIDED);
    System.out.println("array|depth|references|bytes|handle");

    RuntimeException cause = new IllegalStateException("sample");
    Exception wrapped = reject(new ObjectInputStream(bytes(packet)), i -> { throw cause; });
    check(wrapped.getCause() == cause);
    check(reject(new ObjectInputStream(bytes(packet)), i -> null).getCause() == null);
    System.out.println("null-status|runtime-exception|cause");

    ObjectInputFilter size = ObjectInputFilter.Config.createFilter("maxarray=3");
    reject(new ObjectInputStream(bytes(new Redirect())), size);
    reject(new Substitute(bytes("substitute")), size);
    System.out.println("readResolve|resolveObject|replacement-length");

    Object proxy = Proxy.newProxyInstance(StreamFilters.class.getClassLoader(), new Class<?>[]{Runnable.class}, new Handler());
    reject(new ObjectInputStream(bytes(proxy)), i -> i.serialClass() == Runnable.class ? REJECTED : UNDECIDED);
    System.out.println("proxy-interface");

    try (ObjectInputStream in = new ObjectInputStream(bytes("text"))) {
      check("text".equals(in.readUnshared()));
      expect(IllegalStateException.class, () -> in.setObjectInputFilter(allow));
    }
    ObjectInputFilter.Config.setSerialFilter(deny);
    try (ObjectInputStream in = new ObjectInputStream(bytes(packet))) {
      check(in.getObjectInputFilter() == deny);
      expect(IllegalStateException.class, () -> in.setObjectInputFilter(null));
      check(in.getObjectInputFilter() == deny);
      expect(InvalidClassException.class, in::readObject);
    }
    try (ObjectInputStream in = new ObjectInputStream(bytes(packet))) {
      in.setObjectInputFilter(allow);
      check(in.getObjectInputFilter() == allow);
      check(in.readObject() instanceof Packet);
    }
    System.out.println("unshared|late|global|per-stream");
  }
}
