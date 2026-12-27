package javax.xml.crypto.dsig.keyinfo;

import java.security.KeyException;
import java.security.PublicKey;
import javax.xml.crypto.XMLStructure;

public interface KeyValue extends XMLStructure {
  String DSA_TYPE = "http://www.w3.org/2000/09/xmldsig#DSAKeyValue";
  String RSA_TYPE = "http://www.w3.org/2000/09/xmldsig#RSAKeyValue";
  String EC_TYPE = "http://www.w3.org/2009/xmldsig11#ECKeyValue";

  PublicKey getPublicKey() throws KeyException;
}
