package java.rmi.server;

import java.io.*;
import sun.rmi.server.UnicastServerRef;
import sun.rmi.server.UnicastServerRef2;

/** Install a per-export filter on each call before unmarshalling arguments. */
final class DoppioExport {
  private static void install(ObjectInput in, ObjectInputFilter filter) throws IOException {
    if (filter == null) return;
    if (!(in instanceof ObjectInputStream)) throw new InvalidObjectException("Expected an object input stream");
    ((ObjectInputStream)in).setObjectInputFilter(filter);
  }

  static UnicastServerRef server(int port, ObjectInputFilter filter) {
    return new UnicastServerRef(port) {
      protected void unmarshalCustomCallData(ObjectInput in) throws IOException, ClassNotFoundException {
        super.unmarshalCustomCallData(in);
        install(in,filter);
      }
    };
  }

  static UnicastServerRef server(int port, RMIClientSocketFactory client, RMIServerSocketFactory server,
                                 ObjectInputFilter filter) {
    return new UnicastServerRef2(port,client,server) {
      protected void unmarshalCustomCallData(ObjectInput in) throws IOException, ClassNotFoundException {
        super.unmarshalCustomCallData(in);
        install(in,filter);
      }
    };
  }
}
