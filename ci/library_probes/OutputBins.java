package classes.modern_test;

import java.io.*;
import javax.print.attribute.standard.OutputBin;

public final class OutputBins {
  static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
  }


  public static void main(String[] args) throws Exception {
    check(OutputBin.class.isSealed(), "sealed");
    Class<?>[] permitted = OutputBin.class.getPermittedSubclasses();
    check(permitted.length==1 && permitted[0].getName().equals("sun.print.CustomOutputBin"), "permitted provider");
    check(OutputBin.FACE_UP.getValue()==8 && OutputBin.TOP.getCategory()==OutputBin.class &&
      OutputBin.FACE_DOWN.getName().equals("output-bin") && OutputBin.LARGE_CAPACITY.toString().equals("large-capacity"), "bins");
    check(OutputBin.TOP.toString().equals("top"), "top");
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (ObjectOutputStream out = new ObjectOutputStream(bytes)) { out.writeObject(OutputBin.TOP); }
    try (ObjectInputStream in = new ObjectInputStream(new ByteArrayInputStream(bytes.toByteArray()))) {
      check(in.readObject()==OutputBin.TOP, "canonical serialization");
    }
    System.out.println("PRINT|sealed|bins|labels|serialization");
  }
}
