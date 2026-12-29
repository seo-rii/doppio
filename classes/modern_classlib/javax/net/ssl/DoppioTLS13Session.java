package javax.net.ssl;

import java.io.ByteArrayInputStream;
import java.security.Principal;
import java.security.cert.*;
import java.util.*;

/** Metadata of one authenticated connection. Node owns the session tickets. */
final class DoppioTLS13Session implements SSLSession {
  private final long started = System.currentTimeMillis();
  private final Map<String,Object> values = new LinkedHashMap<>();
  private volatile Context context;

  // The JSSE TLS 1.3 client caches its initial connection by ID. The server
  // associates it with a context but only indexes separately issued tickets.
  // Node retains ticket material. There is no ticket entry or resumption here.
  static final class Context implements SSLSessionContext {
    private final boolean client;
    private final LinkedHashMap<String,DoppioTLS13Session> entries = new LinkedHashMap<>(16,0.75f,true);
    private int limit = 20480, timeout = 86400;

    Context(boolean client) {
      this.client = client;
      int capacity = Integer.getInteger("javax.net.ssl.sessionCacheSize",limit);
      if (capacity >= 0) limit = capacity;
    }

    private static String key(byte[] id) { return Base64.getEncoder().encodeToString(id); }

    synchronized void attach(DoppioTLS13Session session) {
      session.context = this;
      if (!client) return;
      entries.put(key(session.id),session);
      trim();
    }

    synchronized void detach(DoppioTLS13Session session) {
      if (session.context != this) return;
      if (client) entries.remove(key(session.id),session);
      session.context = null;
    }

    private boolean expired(DoppioTLS13Session session, long now) {
      return timeout != 0 && now - session.started >= timeout * 1000L;
    }

    private void sweep(long now) {
      if (timeout == 0) return;
      Iterator<DoppioTLS13Session> it = entries.values().iterator();
      while (it.hasNext()) {
        DoppioTLS13Session entry = it.next();
        if (expired(entry,now)) {
          it.remove();
          entry.context = null;
        }
      }
    }

    private void trim() {
      if (limit == 0 || entries.size() <= limit) return;
      sweep(System.currentTimeMillis());
      // Eviction from the lookup cache does not invalidate the live connection.
      Iterator<DoppioTLS13Session> it = entries.values().iterator();
      while (entries.size() > limit) {
        it.next();
        it.remove();
      }
    }

    @Override public synchronized SSLSession getSession(byte[] id) {
      Objects.requireNonNull(id);
      if (id.length != 32) return null;
      DoppioTLS13Session entry = entries.get(key(id));
      if (entry != null && expired(entry,System.currentTimeMillis())) {
        detach(entry);
        return null;
      }
      return entry;
    }

    @Override public synchronized Enumeration<byte[]> getIds() {
      sweep(System.currentTimeMillis());
      List<byte[]> ids = new ArrayList<>(entries.size());
      for (DoppioTLS13Session session : entries.values()) ids.add(session.getId());
      return Collections.enumeration(ids);
    }

    @Override public synchronized int getSessionTimeout() { return timeout; }
    @Override public synchronized void setSessionTimeout(int seconds) {
      if (seconds < 0) throw new IllegalArgumentException("Negative timeout");
      timeout = seconds;
    }
    @Override public synchronized int getSessionCacheSize() { return limit; }
    @Override public synchronized void setSessionCacheSize(int size) {
      if (size < 0) throw new IllegalArgumentException("Negative cache size");
      limit = size;
      trim();
    }
  }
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
  @Override public boolean isValid() { return context != null; }
  @Override public void invalidate() {
    Context current = context;
    if (current != null) current.detach(this);
  }
  @Override public SSLSessionContext getSessionContext() {
    SecurityManager manager = System.getSecurityManager();
    if (manager != null) manager.checkPermission(new SSLPermission("getSSLSessionContext"));
    return context;
  }
  // Match the default JSSE buffer bounds. The record allowance includes a
  // header, IV, fragment, padding and MAC. This is not a wire format change.
  @Override public int getPacketBufferSize() { return 5 + 16 + 16384 + 256 + 48; }
  @Override public int getApplicationBufferSize() {
    return getPacketBufferSize() - 5 - (host == null ? 0 : 12 + 16);
  }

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
  @Override public Object getValue(String name) {
    synchronized (values) { return values.get(key(name)); }
  }
  @Override public String[] getValueNames() {
    synchronized (values) { return values.keySet().toArray(new String[0]); }
  }
  @Override public void putValue(String name, Object value) {
    if (value == null) throw new IllegalArgumentException("Null value");
    // Publish the replacement before dispatching callbacks. Never invoke
    // application code under the session or cache lock.
    Object previous;
    synchronized (values) { previous = values.put(key(name),value); }
    if (previous instanceof SSLSessionBindingListener)
      ((SSLSessionBindingListener)previous).valueUnbound(new SSLSessionBindingEvent(this,name));
    if (value instanceof SSLSessionBindingListener)
      ((SSLSessionBindingListener)value).valueBound(new SSLSessionBindingEvent(this,name));
  }
  @Override public void removeValue(String name) {
    Object previous;
    synchronized (values) { previous = values.remove(key(name)); }
    if (previous instanceof SSLSessionBindingListener)
      ((SSLSessionBindingListener)previous).valueUnbound(new SSLSessionBindingEvent(this,name));
  }
}
