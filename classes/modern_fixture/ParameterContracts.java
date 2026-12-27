package classes.modern_test;

import java.math.BigInteger;
import java.net.URI;
import java.security.DrbgParameters;
import java.security.InvalidParameterException;
import java.security.SecureRandomParameters;
import java.security.cert.URICertStoreParameters;
import java.security.spec.*;
import java.util.Arrays;
import java.util.function.Supplier;
import javax.crypto.DecapsulateException;
import javax.crypto.spec.ChaCha20ParameterSpec;
import javax.security.auth.kerberos.EncryptionKey;
import javax.security.auth.kerberos.KerberosCredMessage;
import javax.security.auth.kerberos.KerberosPrincipal;
import javax.xml.crypto.dsig.CanonicalizationMethod;
import javax.xml.crypto.dsig.DigestMethod;
import javax.xml.crypto.dsig.SignatureMethod;
import javax.xml.crypto.dsig.keyinfo.KeyValue;
import javax.xml.crypto.dsig.spec.RSAPSSParameterSpec;

/** Opaque sentinel bytes and numbers exercise storage only, without a provider. */
public final class ParameterContracts {
  private static void check(boolean condition) {
    if (!condition) throw new AssertionError();
  }

  private static void reject(Class<? extends RuntimeException> type, Runnable test) {
    try {
      test.run();
      throw new AssertionError(type);
    } catch (RuntimeException e) {
      if (type != e.getClass()) throw e;
    }
  }

  private static void independent(Supplier<byte[]> getter) {
    byte[] first = getter.get();
    check(first[0] == 1);
    first[0] = 9;
    check(getter.get()[0] == 1);
  }

  private static void named() {
    NamedParameterSpec ed = NamedParameterSpec.ED25519;
    NamedParameterSpec x = NamedParameterSpec.X448;
    NamedParameterSpec legacy = new ECGenParameterSpec("custom");
    check("custom".equals(legacy.getName()));
    byte[] bytes = {1};
    EdECPrivateKeySpec a = new EdECPrivateKeySpec(ed, bytes);
    XECPrivateKeySpec b = new XECPrivateKeySpec(x, bytes);
    EdDSAParameterSpec c = new EdDSAParameterSpec(true, bytes);
    bytes[0] = 0;
    independent(a::getBytes);
    independent(b::getScalar);
    independent(() -> c.getContext().get());
    check(a.getParams() == ed && b.getParams() == x && c.isPrehash());
    check(!new EdDSAParameterSpec(false).getContext().isPresent());
    check(new EdDSAParameterSpec(false, new byte[0]).getContext().get().length == 0);
    check(new EdDSAParameterSpec(false, new byte[255]).getContext().get().length == 255);
    var point = new EdECPoint(true, BigInteger.ZERO);
    var pub = new EdECPublicKeySpec(ed, point);
    var other = new XECPublicKeySpec(x, BigInteger.ONE);
    check(pub.getParams() == ed && pub.getPoint() == point && point.isXOdd() && point.getY() == BigInteger.ZERO);
    check(other.getParams() == x && other.getU() == BigInteger.ONE);
    reject(InvalidParameterException.class, () -> new EdDSAParameterSpec(true, new byte[256]));
    reject(NullPointerException.class, () -> new EdDSAParameterSpec(true, null));
    reject(NullPointerException.class, () -> new EdECPoint(true, null));
    reject(NullPointerException.class, () -> new EdECPublicKeySpec(null, point));
    reject(NullPointerException.class, () -> new XECPrivateKeySpec(x, null));
    reject(NullPointerException.class, () -> new NamedParameterSpec(null));
    System.out.println("NAMED|" + ed.getName() + "|" + x.getName() + "|copies=3|rejected=6");
  }

  private static void encodings() {
    byte[] bytes = {1};
    var p = new PKCS8EncodedKeySpec(bytes, "opaque");
    var q = new X509EncodedKeySpec(bytes, "named");
    check(new PKCS8EncodedKeySpec(bytes).getAlgorithm() == null);
    check(new X509EncodedKeySpec(bytes).getAlgorithm() == null);
    bytes[0] = 0;
    independent(p::getEncoded);
    independent(q::getEncoded);
    check("opaque".equals(p.getAlgorithm()) && "named".equals(q.getAlgorithm()));
    reject(IllegalArgumentException.class, () -> new X509EncodedKeySpec(bytes, ""));
    reject(NullPointerException.class, () -> new PKCS8EncodedKeySpec(bytes, null));
    reject(NullPointerException.class, () -> new X509EncodedKeySpec(null));
    var cause = new IllegalArgumentException("test");
    check(new DecapsulateException("data", cause).getCause() == cause);
    check(new InvalidParameterException("data", cause).getCause() == cause);
    check(new InvalidParameterException(cause).getCause() == cause);
    System.out.println("FORMATS|" + p.getFormat() + "|" + q.getFormat() + "|copies=2|rejected=3");
  }

  private static void requests() {
    byte[] bytes = new byte[12];
    bytes[0] = 1;
    var inst = DrbgParameters.instantiation(-1, DrbgParameters.Capability.PR_AND_RESEED, bytes);
    var next = DrbgParameters.nextBytes(0, false, bytes);
    var reseed = DrbgParameters.reseed(true, bytes);
    var input = new ChaCha20ParameterSpec(bytes, -1);
    bytes[0] = 0;
    independent(inst::getPersonalizationString);
    independent(next::getAdditionalInput);
    independent(reseed::getAdditionalInput);
    independent(input::getNonce);
    check(inst instanceof SecureRandomParameters && inst.getCapability().supportsPredictionResistance());
    check(inst.getStrength() == -1 && !next.getPredictionResistance() && next.getStrength() == 0);
    check(reseed.getPredictionResistance() && input.getCounter() == -1);
    check(DrbgParameters.reseed(false, null).getAdditionalInput() == null);
    check(DrbgParameters.Capability.RESEED_ONLY.supportsReseeding());
    check(!DrbgParameters.Capability.NONE.supportsReseeding());
    reject(IllegalArgumentException.class, () -> DrbgParameters.nextBytes(-2, true, null));
    reject(NullPointerException.class, () -> DrbgParameters.instantiation(1, null, null));
    reject(IllegalArgumentException.class, () -> new ChaCha20ParameterSpec(new byte[11], 0));
    reject(IllegalArgumentException.class, () -> new ChaCha20ParameterSpec(new byte[13], 0));
    reject(NullPointerException.class, () -> new ChaCha20ParameterSpec(null, 0));
    System.out.println("REQUESTS|" + Arrays.toString(DrbgParameters.Capability.values()) + "|copies=4|rejected=5");
  }

  private static void metadata() {
    var mask = MGF1ParameterSpec.SHA3_384;
    var params = new PSSParameterSpec("A", "B", mask, 0, PSSParameterSpec.TRAILER_FIELD_BC);
    var xml = new RSAPSSParameterSpec(params);
    check(xml.getPSSParameterSpec() == params && params.getMGFParameters() == mask);
    check(params.getSaltLength() == 0 && params.getTrailerField() == 1);
    check(new PSSParameterSpec("x", "y", null, 0, 0).getMGFParameters() == null);
    reject(NullPointerException.class, () -> new RSAPSSParameterSpec(null));
    reject(IllegalArgumentException.class, () -> new PSSParameterSpec("x", "y", null, -1, 0));
    reject(IllegalArgumentException.class, () -> new PSSParameterSpec("x", "y", null, 0, -1));
    BigInteger z = BigInteger.ZERO;
    check(new RSAPublicKeySpec(z, z, params).getParams() == params);
    check(new RSAPrivateKeySpec(z, z, params).getParams() == params);
    check(new RSAKeyGenParameterSpec(0, null, params).getKeyParams() == params);
    check(new RSAPrivateCrtKeySpec(z, z, z, z, z, z, z, z, params).getParams() == params);
    var entry = new RSAOtherPrimeInfo(z, z, z);
    RSAOtherPrimeInfo[] entries = {entry};
    var many = new RSAMultiPrimePrivateCrtKeySpec(z, z, z, z, z, z, z, z, entries, params);
    entries[0] = null;
    many.getOtherPrimeInfo()[0] = null;
    check(many.getOtherPrimeInfo()[0] == entry && many.getParams() == params);
    reject(IllegalArgumentException.class,
        () -> new RSAMultiPrimePrivateCrtKeySpec(z, z, z, z, z, z, z, z, new RSAOtherPrimeInfo[0], params));
    System.out.println("PARAMETERS|" + params + "|references=5|rejected=4");
  }

  private static int fields(Class<?> owner, String names) throws ReflectiveOperationException {
    int fingerprint = 1;
    for (String name : names.split(" ")) {
      String uri = (String) owner.getField(name).get(null);
      fingerprint = fingerprint * 31 + uri.hashCode();
    }
    return fingerprint;
  }

  private static void identifiers() throws Exception {
    var locator = new URICertStoreParameters(URI.create("urn:example:opaque"));
    var copy = locator.clone();
    check(copy != locator && copy.equals(locator) && copy.hashCode() == locator.hashCode());
    reject(NullPointerException.class, () -> new URICertStoreParameters(null));
    int[] labels = {
      fields(CanonicalizationMethod.class, "INCLUSIVE INCLUSIVE_WITH_COMMENTS EXCLUSIVE EXCLUSIVE_WITH_COMMENTS INCLUSIVE_11 " +
          "INCLUSIVE_11_WITH_COMMENTS"),
      fields(DigestMethod.class, "SHA1 SHA224 SHA256 SHA384 SHA512 " +
          "RIPEMD160 SHA3_224 SHA3_256 SHA3_384 SHA3_512"),
      fields(SignatureMethod.class, "DSA_SHA1 DSA_SHA256 RSA_SHA1 RSA_SHA224 RSA_SHA256 " +
          "RSA_SHA384 RSA_SHA512 SHA1_RSA_MGF1 SHA224_RSA_MGF1 SHA256_RSA_MGF1 " +
          "SHA384_RSA_MGF1 SHA512_RSA_MGF1 ECDSA_SHA1 ECDSA_SHA224 ECDSA_SHA256 " +
          "ECDSA_SHA384 ECDSA_SHA512 HMAC_SHA1 HMAC_SHA224 HMAC_SHA256 " +
          "HMAC_SHA384 HMAC_SHA512 RSA_PSS ED25519 ED448"),
      fields(KeyValue.class, "DSA_TYPE RSA_TYPE EC_TYPE")
    };
    System.out.println("IDENTIFIERS|" + locator + "|" + Arrays.toString(labels));
  }

  private static void lifetime() throws Exception {
    byte[] bytes = {1, 2, 3};
    var first = new EncryptionKey(bytes, 17);
    var peer = new EncryptionKey(bytes, 17);
    bytes[0] = 0;
    independent(first::getEncoded);
    check(first.getKeyType() == 17 && first.getFormat().equals("RAW"));
    check(first.equals(peer) && peer.equals(first) && first.hashCode() == peer.hashCode());
    String label = first.getAlgorithm();
    first.destroy(); first.destroy();
    check(first.isDestroyed() && !first.equals(peer) && first.equals(first));
    reject(IllegalStateException.class, first::getEncoded);
    reject(IllegalStateException.class, first::getFormat);
    reject(IllegalStateException.class, first::getKeyType);
    reject(IllegalStateException.class, first::getAlgorithm);
    System.out.println("KEY|" + label + "|" + first + "|hash=" + first.hashCode() + "|rejected=4");
    peer.destroy();
  }

  private static void messages() {
    var a = new KerberosPrincipal("A@EXAMPLE.TEST");
    var b = new KerberosPrincipal("B@EXAMPLE.TEST");
    byte[] bytes = {1, 2};
    var message = new KerberosCredMessage(a, b, bytes);
    var copy = new KerberosCredMessage(a, b, bytes);
    bytes[0] = 0;
    independent(message::getEncoded);
    check(message.equals(copy) && message.hashCode() == copy.hashCode());
    check(message.getSender() == a && message.getRecipient() == b);
    String label = message.toString();
    message.destroy(); message.destroy();
    check(message.isDestroyed() && !message.equals(copy) && message.equals(message));
    reject(IllegalStateException.class, message::getEncoded);
    reject(IllegalStateException.class, message::getSender);
    reject(IllegalStateException.class, message::getRecipient);
    System.out.println("MESSAGE|" + label + "|" + message + "|hash=" + message.hashCode() + "|rejected=3");
    copy.destroy();
  }

  public static void main(String[] args) throws Exception {
    named();
    encodings();
    requests();
    metadata();
    identifiers();
    lifetime();
    messages();
  }
}
