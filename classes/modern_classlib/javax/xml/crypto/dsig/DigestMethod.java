package javax.xml.crypto.dsig;

import java.security.spec.AlgorithmParameterSpec;
import javax.xml.crypto.AlgorithmMethod;
import javax.xml.crypto.XMLStructure;

public interface DigestMethod extends XMLStructure, AlgorithmMethod {
  String SHA1 = "http://www.w3.org/2000/09/xmldsig#sha1";
  String SHA224 = "http://www.w3.org/2001/04/xmldsig-more#sha224";
  String SHA256 = "http://www.w3.org/2001/04/xmlenc#sha256";
  String SHA384 = "http://www.w3.org/2001/04/xmldsig-more#sha384";
  String SHA512 = "http://www.w3.org/2001/04/xmlenc#sha512";
  String RIPEMD160 = "http://www.w3.org/2001/04/xmlenc#ripemd160";
  String SHA3_224 = "http://www.w3.org/2007/05/xmldsig-more#sha3-224";
  String SHA3_256 = "http://www.w3.org/2007/05/xmldsig-more#sha3-256";
  String SHA3_384 = "http://www.w3.org/2007/05/xmldsig-more#sha3-384";
  String SHA3_512 = "http://www.w3.org/2007/05/xmldsig-more#sha3-512";

  AlgorithmParameterSpec getParameterSpec();
}
