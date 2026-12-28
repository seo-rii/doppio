package classes.modern_test;

import java.io.*;
import java.util.function.BinaryOperator;
import static java.io.ObjectInputFilter.Status.*;

public class StreamFactory {
  public static void main(String[] args) throws Exception {
    ObjectInputFilter system = info -> UNDECIDED;
    ObjectInputFilter requested = info -> ALLOWED;
    ObjectInputFilter enforced = info -> REJECTED;
    int[] calls = new int[2];
    BinaryOperator<ObjectInputFilter> combine = (current, next) -> {
      if (current == null && next == system) {
        calls[0]++;
        return system;
      }
      if (current == system && next == requested) {
        calls[1]++;
        return enforced;
      }
      throw new AssertionError();
    };
    ObjectInputFilter.Config.setSerialFilterFactory(combine);
    ObjectInputFilter.Config.setSerialFilter(system);
    ByteArrayOutputStream data = new ByteArrayOutputStream();
    try (ObjectOutputStream writer = new ObjectOutputStream(data)) {
      writer.writeObject(new int[]{5, 7});
    }
    try (ObjectInputStream stream = new ObjectInputStream(new ByteArrayInputStream(data.toByteArray()))) {
      if (stream.getObjectInputFilter() != system) throw new AssertionError();
      stream.setObjectInputFilter(requested);
      if (stream.getObjectInputFilter() != enforced) throw new AssertionError();
      try {
        stream.readObject();
        throw new AssertionError();
      } catch (InvalidClassException expected) {
        if (calls[0] != 1 || calls[1] != 1) throw new AssertionError();
        System.out.println("factory|initial|compose|enforced");
      }
    }
  }
}
