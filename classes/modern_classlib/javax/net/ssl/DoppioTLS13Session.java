package javax.net.ssl;

import java.io.ByteArrayInputStream;
import java.security.Principal;
import java.security.cert.*;
import java.util.*;

/** Metadata of one authenticated connection. Node owns the session tickets. */
final class DoppioTLS13Session implements SSLSession {
  private long started = System.currentTimeMillis();
  private volatile long accessed = started;
  private Map<String,Object> values = new LinkedHashMap<>();
  private final List<DoppioTLS13Session> children = new ArrayList<>();
  private Object ticket;
  private volatile Context context;

  // The JSSE TLS 1.3 client caches its initial connection by ID. The server
  // associates it with a context but only indexes separately issued tickets.
  // The client also indexes each ticket under its own opaque session ID.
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
      session.ticket = null;
      for (DoppioTLS13Session child : session.children) detach(child);
      session.children.clear();
    }

    // JSSE processes NewSessionTicket messages when it reads the stream.
    // The host supplies only an opaque handle and a local, non-secret ID.
    synchronized void received(DoppioTLS13Socket socket, DoppioTLS13Session parent) {
      if (!client || parent.context != this || timeout > 7 * 86400 ||
          expired(parent,System.currentTimeMillis())) return;
      while (true) {
        Object handle = new Object();
        String identifier = DoppioTLS13.ticket0(socket,handle);
        if (identifier == null) return;
        DoppioTLS13Session child = new DoppioTLS13Session(parent,handle,identifier);
        parent.children.add(child);
        attach(child);
      }
    }

    synchronized DoppioTLS13Session claim(String host, int port, String[] ciphers) {
      sweep(System.currentTimeMillis());
      Iterator<DoppioTLS13Session> it = entries.values().iterator();
      while (it.hasNext()) {
        DoppioTLS13Session entry = it.next();
        if (entry.ticket != null && entry.port == port && host.equals(entry.host) &&
            Arrays.asList(ciphers).contains(entry.cipher)) {
          // TLS 1.3 tickets are offered once, even when negotiation fails.
          it.remove();
          return entry;
        }
      }
      return null;
    }

    private boolean expired(DoppioTLS13Session session, long now) {
      return timeout != 0 && now - session.started >= timeout * 1000L;
    }

    private void sweep(long now) {
      if (timeout == 0) return;
      List<DoppioTLS13Session> stale = new ArrayList<>();
      for (DoppioTLS13Session entry : entries.values()) if (expired(entry,now)) stale.add(entry);
      for (DoppioTLS13Session entry : stale) detach(entry);
    }

    private void trim() {
      if (limit == 0 || entries.size() <= limit) return;
      sweep(System.currentTimeMillis());
      // Eviction from the lookup cache does not invalidate the live connection.
      Iterator<DoppioTLS13Session> it = entries.values().iterator();
      while (entries.size() > limit) {
        it.next().ticket = null;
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

  private DoppioTLS13Session(DoppioTLS13Session parent, Object handle, String identifier) {
    host = parent.host;
    port = parent.port;
    cipher = parent.cipher;
    started = parent.started;
    values = parent.values;
    local = parent.local;
    peer = parent.peer;
    ticket = handle;
    id = Base64.getDecoder().decode(identifier);
  }

  Object takeTicket() {
    Object handle = ticket;
    ticket = null;
    return handle;
  }

  void resumed(String suite) {
    cipher = suite;
    accessed = System.currentTimeMillis();
  }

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
  @Override public long getLastAccessedTime() { return accessed; }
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
