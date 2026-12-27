package classes.modern_test;

import java.security.*;
import java.security.interfaces.*;
import java.security.spec.*;
import java.util.Optional;
import javax.crypto.KDFParameters;
import javax.crypto.SecretKey;
import javax.crypto.spec.HKDFParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import javax.xml.crypto.dsig.SignatureMethod;

public final class ParameterMetadata25 {
  private static void check(boolean condition) {
    if (!condition) throw new AssertionError();
  }

  private static void reject(Class<? extends RuntimeException> type, Runnable action) {
    try {
      action.run();
      throw new AssertionError(type);
    } catch (RuntimeException e) {
      if (e.getClass() != type) throw e;
    }
  }

  private static void interfaces() throws Exception {
    check(AsymmetricKey.class.isAssignableFrom(PrivateKey.class));
    check(AsymmetricKey.class.isAssignableFrom(PublicKey.class));
    // Check the runtime supertype without a source dependency on a preview symbol.
    Class<?> marker = Class.forName("java.security.DEREncodable");
    check(marker.isAssignableFrom(AsymmetricKey.class));
    check(marker.isAssignableFrom(X509EncodedKeySpec.class));
    check(marker.isAssignableFrom(PKCS8EncodedKeySpec.class));
    check(AlgorithmParameterSpec.class.isAssignableFrom(DSAParams.class));
    check(KDFParameters.class.isInterface());
    Class<?>[] keys = {DSAPrivateKey.class, DSAPublicKey.class, ECPrivateKey.class, ECPublicKey.class,
        EdECPrivateKey.class, EdECPublicKey.class, XECPrivateKey.class, XECPublicKey.class,
        RSAPrivateKey.class, RSAPublicKey.class};
    int bridges = 0;
    for (Class<?> owner : keys) {
      check(owner.getDeclaredMethod("getParams").isDefault());
      for (var method : owner.getDeclaredMethods()) {
        if (method.isBridge() && method.getName().equals("getParams")) {
          check(method.getReturnType() == AlgorithmParameterSpec.class);
          bridges++;
        }
      }
    }
    EdECPrivateKey absent = new EdECPrivateKey() {
      public Optional<byte[]> getBytes() { return Optional.empty(); }
      public String getAlgorithm() { return "metadata"; }
      public String getFormat() { return null; }
      public byte[] getEncoded() { return null; }
    };
    check(absent.getParams() == null && ((AsymmetricKey) absent).getParams() == null);
    System.out.println("INTERFACES|defaults=" + keys.length + "|bridges=" + bridges + "|absent=true");
  }

  private static void labels() throws Exception {
    StringBuilder labels = new StringBuilder();
    for (NamedParameterSpec spec : new NamedParameterSpec[]{NamedParameterSpec.ML_DSA_44,
        NamedParameterSpec.ML_DSA_65, NamedParameterSpec.ML_DSA_87, NamedParameterSpec.ML_KEM_512,
        NamedParameterSpec.ML_KEM_768, NamedParameterSpec.ML_KEM_1024}) {
      labels.append('|').append(spec.getName());
    }
    int fingerprint = 1;
    for (String size : new String[]{"224", "256", "384", "512"}) {
      for (String field : new String[]{"SHA3_" + size + "_RSA_MGF1", "ECDSA_SHA3_" + size}) {
        String uri = (String) SignatureMethod.class.getField(field).get(null);
        fingerprint = fingerprint * 31 + uri.hashCode();
      }
    }
    System.out.println("LABELS" + labels + "|xml=" + fingerprint);
  }

  private static void snapshots() {
    byte[] bytes = {1, 2};
    SecretKey handle = new SecretKeySpec(bytes, "metadata");
    var builder = HKDFParameterSpec.ofExtract();
    check(builder.extractOnly().ikms().isEmpty());
    check(builder.addIKM(new byte[0]).addSalt(new byte[0]).extractOnly().salts().isEmpty());
    var first = builder.addIKM(bytes).addSalt(handle).extractOnly();
    var second = builder.addIKM(handle).addSalt(bytes).thenExpand(bytes, 5);
    var last = HKDFParameterSpec.expandOnly(handle, bytes, 1);
    bytes[0] = 0;
    builder.addIKM(bytes);
    check(first.ikms().size() == 1 && second.ikms().size() == 2 && second.salts().size() == 2);
    check(first.ikms().get(0).getEncoded()[0] == 1 && second.salts().get(1).getEncoded()[0] == 1);
    check(first.salts().get(0) == handle && second.ikms().get(1) == handle && last.prk() == handle);
    second.info()[0] = 9;
    last.info()[0] = 9;
    check(second.info()[0] == 1 && last.info()[0] == 1 && second.length() == 5 && last.length() == 1);
    check(HKDFParameterSpec.expandOnly(handle, null, 1).info() == null);
    check(builder.thenExpand(null, 5).info() == null);
    reject(UnsupportedOperationException.class, () -> first.ikms().clear());
    reject(UnsupportedOperationException.class, () -> second.salts().clear());
    reject(IllegalArgumentException.class, () -> builder.thenExpand(null, -1));
    reject(IllegalArgumentException.class, () -> HKDFParameterSpec.expandOnly(handle, null, 0));
    reject(NullPointerException.class, () -> HKDFParameterSpec.expandOnly(null, null, 1));
    reject(NullPointerException.class, () -> builder.addSalt((byte[]) null));
    reject(NullPointerException.class, () -> builder.addIKM((SecretKey) null));
    System.out.println("SNAPSHOTS|bytes=" + first.ikms().get(0).getAlgorithm() + "|copied=true|rejected=7");
  }

  public static void main(String[] args) throws Exception {
    interfaces();
    labels();
    snapshots();
  }
}
