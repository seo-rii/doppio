package javax.net.ssl;

import java.io.ByteArrayInputStream;
import java.security.Principal;
import java.security.cert.*;
import java.util.*;

/** Metadata of one authenticated connection. Node owns the session tickets. */
final class DoppioTLS13Session implements SSLSession {
  private final long started = System.currentTimeMillis();
  private final Map<String,Object> values = new LinkedHashMap<>();
  private volatile boolean valid;
  private String host, cipher = "SSL_NULL_WITH_NULL_NULL";
  private int port = -1;
  private byte[] id = {};
  private X509Certificate[] local, peer;

  DoppioTLS13Session() {}

  DoppioTLS13Session(String host, int port, String cipher, String identifier, String remote, String own)
      throws SSLException {
    this.host = host;
    this.port = port;
    this.cipher = cipher;
    try {
      id = Base64.getDecoder().decode(identifier);
      peer = parse(remote);
      local = parse(own);
    } catch (CertificateException | IllegalArgumentException failed) {
      throw new SSLException("Invalid TLS certificate metadata",failed);
    }
    valid = true;
  }

  private static X509Certificate[] parse(String data) throws CertificateException {
    if (data.isEmpty()) return null;
    CertificateFactory factory = CertificateFactory.getInstance("X.509");
    String[] entries = data.split("\n");
    X509Certificate[] result = new X509Certificate[entries.length];
    for (int i=0;i<entries.length;i++) {
      byte[] der = Base64.getDecoder().decode(entries[i]);
      result[i] = (X509Certificate)factory.generateCertificate(new ByteArrayInputStream(der));
    }
    return result;
  }

  @Override public String getProtocol() { return host == null ? "NONE" : DoppioTLS13.VERSION; }
  @Override public String getCipherSuite() { return cipher; }
  @Override public String getPeerHost() { return host; }
  @Override public int getPeerPort() { return port; }
  @Override public byte[] getId() { return id.clone(); }
  @Override public long getCreationTime() { return started; }
  @Override public long getLastAccessedTime() { return started; }
  @Override public boolean isValid() { return valid; }
  @Override public void invalidate() { valid = false; }
  @Override public SSLSessionContext getSessionContext() { return null; }
  @Override public int getApplicationBufferSize() { return 16384; }
  @Override public int getPacketBufferSize() { return 16384 + 256 + 5; }

  @Override public Certificate[] getPeerCertificates() throws SSLPeerUnverifiedException {
    if (peer == null) throw new SSLPeerUnverifiedException("No peer certificate");
    return peer.clone();
  }
  @Override public Principal getPeerPrincipal() throws SSLPeerUnverifiedException {
    if (peer == null) throw new SSLPeerUnverifiedException("No peer certificate");
    return peer[0].getSubjectX500Principal();
  }
  @Override public Certificate[] getLocalCertificates() { return local == null ? null : local.clone(); }
  @Override public Principal getLocalPrincipal() {
    return local == null ? null : local[0].getSubjectX500Principal();
  }
  @Override public javax.security.cert.X509Certificate[] getPeerCertificateChain() {
    throw new UnsupportedOperationException("Use getPeerCertificates()");
  }

  private static String key(String name) {
    if (name == null) throw new IllegalArgumentException("Null name");
    return name;
  }
  @Override public synchronized Object getValue(String name) { return values.get(key(name)); }
  @Override public synchronized String[] getValueNames() { return values.keySet().toArray(new String[0]); }
  @Override public synchronized void putValue(String name, Object value) {
    if (value == null) throw new IllegalArgumentException("Null value");
    Object previous = values.put(key(name),value);
    if (previous instanceof SSLSessionBindingListener)
      ((SSLSessionBindingListener)previous).valueUnbound(new SSLSessionBindingEvent(this,name));
    if (value instanceof SSLSessionBindingListener)
      ((SSLSessionBindingListener)value).valueBound(new SSLSessionBindingEvent(this,name));
  }
  @Override public synchronized void removeValue(String name) {
    Object previous = values.remove(key(name));
    if (previous instanceof SSLSessionBindingListener)
      ((SSLSessionBindingListener)previous).valueUnbound(new SSLSessionBindingEvent(this,name));
  }
}
