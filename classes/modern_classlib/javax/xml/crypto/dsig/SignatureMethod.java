package javax.xml.crypto.dsig;

import java.security.spec.AlgorithmParameterSpec;
import javax.xml.crypto.AlgorithmMethod;
import javax.xml.crypto.XMLStructure;

public interface SignatureMethod extends XMLStructure, AlgorithmMethod {
  String DSA_SHA1 = "http://www.w3.org/2000/09/xmldsig#dsa-sha1";
  String DSA_SHA256 = "http://www.w3.org/2009/xmldsig11#dsa-sha256";
  String RSA_SHA1 = "http://www.w3.org/2000/09/xmldsig#rsa-sha1";
  String RSA_SHA224 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha224";
  String RSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
  String RSA_SHA384 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384";
  String RSA_SHA512 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512";
  String SHA1_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha1-rsa-MGF1";
  String SHA224_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha224-rsa-MGF1";
  String SHA256_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha256-rsa-MGF1";
  String SHA384_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha384-rsa-MGF1";
  String SHA512_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha512-rsa-MGF1";
  String ECDSA_SHA1 = "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha1";
  String ECDSA_SHA224 = "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha224";
  String ECDSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256";
  String ECDSA_SHA384 = "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha384";
  String ECDSA_SHA512 = "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha512";
  String HMAC_SHA1 = "http://www.w3.org/2000/09/xmldsig#hmac-sha1";
  String HMAC_SHA224 = "http://www.w3.org/2001/04/xmldsig-more#hmac-sha224";
  String HMAC_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#hmac-sha256";
  String HMAC_SHA384 = "http://www.w3.org/2001/04/xmldsig-more#hmac-sha384";
  String HMAC_SHA512 = "http://www.w3.org/2001/04/xmldsig-more#hmac-sha512";
  String RSA_PSS = "http://www.w3.org/2007/05/xmldsig-more#rsa-pss";
  String ED25519 = "http://www.w3.org/2021/04/xmldsig-more#eddsa-ed25519";
  String ED448 = "http://www.w3.org/2021/04/xmldsig-more#eddsa-ed448";
  String SHA3_224_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha3-224-rsa-MGF1";
  String SHA3_256_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha3-256-rsa-MGF1";
  String SHA3_384_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha3-384-rsa-MGF1";
  String SHA3_512_RSA_MGF1 = "http://www.w3.org/2007/05/xmldsig-more#sha3-512-rsa-MGF1";
  String ECDSA_SHA3_224 = "http://www.w3.org/2021/04/xmldsig-more#ecdsa-sha3-224";
  String ECDSA_SHA3_256 = "http://www.w3.org/2021/04/xmldsig-more#ecdsa-sha3-256";
  String ECDSA_SHA3_384 = "http://www.w3.org/2021/04/xmldsig-more#ecdsa-sha3-384";
  String ECDSA_SHA3_512 = "http://www.w3.org/2021/04/xmldsig-more#ecdsa-sha3-512";

  AlgorithmParameterSpec getParameterSpec();
}
