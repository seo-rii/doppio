package java.net;

import java.io.InvalidObjectException;
import java.io.ObjectInputStream;
import java.io.ObjectStreamException;
import java.io.Serializable;
import java.nio.file.FileSystem;
import java.nio.file.FileSystems;
import java.nio.file.Path;

/** A pathname value, independent of transport support on the current host. */
public final class UnixDomainSocketAddress extends SocketAddress {
  static final long serialVersionUID = 92902496589351288L;
  private final transient Path path;

  private UnixDomainSocketAddress(Path path) { this.path = path; }

  public static UnixDomainSocketAddress of(String pathname) {
    return of(Path.of(pathname));
  }

  public static UnixDomainSocketAddress of(Path path) {
    FileSystem fs = path.getFileSystem();
    if (fs != FileSystems.getDefault()) throw new IllegalArgumentException();
    Module base = Object.class.getModule();
    Module owner = fs.getClass().getModule();
    // The retained class-path runtime uses unnamed bootstrap mirrors. Only
    // in that mode check the defining loader instead of module identity.
    if (base.isNamed() || owner.isNamed()) {
      if (owner != base) throw new IllegalArgumentException();
    } else if (fs.getClass().getClassLoader() != Object.class.getClassLoader()) {
      throw new IllegalArgumentException();
    }
    return new UnixDomainSocketAddress(path);
  }

  public Path getPath() { return path; }
  public int hashCode() { return path.hashCode(); }
  public String toString() { return path.toString(); }

  public boolean equals(Object other) {
    return other instanceof UnixDomainSocketAddress && path.equals(((UnixDomainSocketAddress)other).path);
  }

  // File-system paths need not be Serializable. Restore through the same
  // validating factory and retain wire compatibility with the JDK proxy.
  private Object writeReplace() throws ObjectStreamException { return new Ser(path.toString()); }
  private void readObject(ObjectInputStream in) throws InvalidObjectException {
    throw new InvalidObjectException("Proxy required");
  }
  private void readObjectNoData() throws InvalidObjectException {
    throw new InvalidObjectException("Proxy required");
  }

  private static final class Ser implements Serializable {
    static final long serialVersionUID = -7955684448513979814L;
    private final String pathname;
    Ser(String pathname) { this.pathname = pathname; }
    private Object readResolve() { return UnixDomainSocketAddress.of(pathname); }
  }
}
