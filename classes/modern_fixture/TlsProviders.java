package classes.modern_test;

import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.security.Principal;
import java.security.cert.Certificate;
import java.util.*;
import javax.net.ssl.*;

@SuppressWarnings("removal")
public final class TlsProviders {
  // The abstract transport methods should never run in a provider-default test.
  static class Engine extends SSLEngine {
    public SSLEngineResult wrap(ByteBuffer[] v0, int v1, int v2, ByteBuffer v3) { throw new AssertionError(); }
    public SSLEngineResult unwrap(ByteBuffer v0, ByteBuffer[] v1, int v2, int v3) { throw new AssertionError(); }
    public Runnable getDelegatedTask() { throw new AssertionError(); }
    public void closeInbound() { throw new AssertionError(); }
    public boolean isInboundDone() { throw new AssertionError(); }
    public void closeOutbound() { throw new AssertionError(); }
    public boolean isOutboundDone() { throw new AssertionError(); }
    public String[] getSupportedCipherSuites() { throw new AssertionError(); }
    public String[] getEnabledCipherSuites() { throw new AssertionError(); }
    public void setEnabledCipherSuites(String[] v0) { throw new AssertionError(); }
    public String[] getSupportedProtocols() { throw new AssertionError(); }
    public String[] getEnabledProtocols() { throw new AssertionError(); }
    public void setEnabledProtocols(String[] v0) { throw new AssertionError(); }
    public SSLSession getSession() { throw new AssertionError(); }
    public void beginHandshake() { throw new AssertionError(); }
    public SSLEngineResult.HandshakeStatus getHandshakeStatus() { throw new AssertionError(); }
    public void setUseClientMode(boolean v0) { throw new AssertionError(); }
    public boolean getUseClientMode() { throw new AssertionError(); }
    public void setNeedClientAuth(boolean v0) { throw new AssertionError(); }
    public boolean getNeedClientAuth() { throw new AssertionError(); }
    public void setWantClientAuth(boolean v0) { throw new AssertionError(); }
    public boolean getWantClientAuth() { throw new AssertionError(); }
    public void setEnableSessionCreation(boolean v0) { throw new AssertionError(); }
    public boolean getEnableSessionCreation() { throw new AssertionError(); }
  }
  static class Client extends SSLSocket {
    public String[] getSupportedCipherSuites() { throw new AssertionError(); }
    public String[] getEnabledCipherSuites() { throw new AssertionError(); }
    public void setEnabledCipherSuites(String[] v0) { throw new AssertionError(); }
    public String[] getSupportedProtocols() { throw new AssertionError(); }
    public String[] getEnabledProtocols() { throw new AssertionError(); }
    public void setEnabledProtocols(String[] v0) { throw new AssertionError(); }
    public SSLSession getSession() { throw new AssertionError(); }
    public void addHandshakeCompletedListener(HandshakeCompletedListener v0) { throw new AssertionError(); }
    public void removeHandshakeCompletedListener(HandshakeCompletedListener v0) { throw new AssertionError(); }
    public void startHandshake() { throw new AssertionError(); }
    public void setUseClientMode(boolean v0) { throw new AssertionError(); }
    public boolean getUseClientMode() { throw new AssertionError(); }
    public void setNeedClientAuth(boolean v0) { throw new AssertionError(); }
    public boolean getNeedClientAuth() { throw new AssertionError(); }
    public void setWantClientAuth(boolean v0) { throw new AssertionError(); }
    public boolean getWantClientAuth() { throw new AssertionError(); }
    public void setEnableSessionCreation(boolean v0) { throw new AssertionError(); }
    public boolean getEnableSessionCreation() { throw new AssertionError(); }
  }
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
  static class Cached extends SecureCacheResponse {
    public Map<String,List<String>> getHeaders() { throw new AssertionError(); }
    public InputStream getBody() { throw new AssertionError(); }
    public String getCipherSuite() { throw new AssertionError(); }
    public List<Certificate> getLocalCertificateChain() { throw new AssertionError(); }
    public List<Certificate> getServerCertificateChain() { throw new AssertionError(); }
    public Principal getPeerPrincipal() { throw new AssertionError(); }
    public Principal getLocalPrincipal() { throw new AssertionError(); }
  }
  static class Https extends HttpsURLConnection {
    Https(URL u) { super(u); }
    public void connect() { throw new AssertionError(); }
    public void disconnect() { throw new AssertionError(); }
    public boolean usingProxy() { throw new AssertionError(); }
    public String getCipherSuite() { throw new AssertionError(); }
    public Certificate[] getLocalCertificates() { throw new AssertionError(); }
    public Certificate[] getServerCertificates() { throw new AssertionError(); }
  }
  interface Task { void run() throws Exception; }
  static void check(boolean ok) { if (!ok) throw new AssertionError(); }
  static void unsupported(Task action) throws Exception {
    try { action.run(); throw new AssertionError("unexpected provider support"); }
    catch (UnsupportedOperationException expected) {}
  }
  public static void main(String[] args) throws Exception {
    Engine engine = new Engine();
    unsupported(engine::getApplicationProtocol);
    unsupported(engine::getHandshakeApplicationProtocol);
    unsupported(engine::getHandshakeApplicationProtocolSelector);
    unsupported(() -> engine.setHandshakeApplicationProtocolSelector((e,list) -> "h2"));
    System.out.println("engine=provider-required");
    try (Client client = new Client()) {
      unsupported(client::getApplicationProtocol);
      unsupported(client::getHandshakeApplicationProtocol);
      unsupported(client::getHandshakeApplicationProtocolSelector);
      unsupported(() -> client.setHandshakeApplicationProtocolSelector(null));
    }
    System.out.println("socket=provider-required");

    Session session = new Session();
    check(SSLSession.class.getMethod("getPeerCertificateChain").isDefault());
    unsupported(session::getPeerCertificateChain);
    unsupported(session::getStatusResponses);
    check(new Cached().getSSLSession().isEmpty());
    Https https = new Https(URI.create("https://example.invalid/").toURL());
    check(https.getSSLSession().isEmpty());
    unsupported(() -> https.setAuthenticator(null));
    System.out.println("session=defaults,optional-empty");

    Engine custom = new Engine() {
      public String getApplicationProtocol() { return "protocol"; }
    };
    check(custom.getApplicationProtocol().equals("protocol"));
    System.out.println("override=" + custom.getApplicationProtocol());
  }
}
