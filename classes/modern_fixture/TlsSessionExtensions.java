package classes.modern_test;

import java.security.Principal;
import java.security.cert.Certificate;
import javax.net.ssl.*;

public final class TlsSessionExtensions {
  static class Session extends ExtendedSSLSession {
    public byte[] getId() { throw new AssertionError(); }
    public SSLSessionContext getSessionContext() { throw new AssertionError(); }
    public long getCreationTime() { throw new AssertionError(); }
    public long getLastAccessedTime() { throw new AssertionError(); }
    public void invalidate() { throw new AssertionError(); }
    public boolean isValid() { throw new AssertionError(); }
    public void putValue(String v0, Object v1) { throw new AssertionError(); }
    public Object getValue(String v0) { throw new AssertionError(); }
    public void removeValue(String v0) { throw new AssertionError(); }
    public String[] getValueNames() { throw new AssertionError(); }
    public Certificate[] getPeerCertificates() { throw new AssertionError(); }
    public Certificate[] getLocalCertificates() { throw new AssertionError(); }
    public Principal getPeerPrincipal() { throw new AssertionError(); }
    public Principal getLocalPrincipal() { throw new AssertionError(); }
    public String getCipherSuite() { throw new AssertionError(); }
    public String getProtocol() { throw new AssertionError(); }
    public String getPeerHost() { throw new AssertionError(); }
    public int getPeerPort() { throw new AssertionError(); }
    public int getPacketBufferSize() { throw new AssertionError(); }
    public int getApplicationBufferSize() { throw new AssertionError(); }
    public String[] getLocalSupportedSignatureAlgorithms() { throw new AssertionError(); }
    public String[] getPeerSupportedSignatureAlgorithms() { throw new AssertionError(); }
  }
  public static void main(String[] args) throws Exception {
    ExtendedSSLSession session = new Session();
    try { session.exportKeyingMaterialData("label",null,8); throw new AssertionError(); }
    catch (UnsupportedOperationException expected) { System.out.println("data=" + expected.getMessage()); }
    try { session.exportKeyingMaterialKey("label","algorithm",null,8); throw new AssertionError(); }
    catch (UnsupportedOperationException expected) { System.out.println("key=" + expected.getMessage()); }
  }
}
