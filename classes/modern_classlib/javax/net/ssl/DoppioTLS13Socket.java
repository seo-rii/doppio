package javax.net.ssl;

import java.io.*;
import java.net.*;
import java.util.*;

final class DoppioTLS13Socket extends SSLSocket {
  private final DoppioTLS13.Settings settings;
  private final Object negotiation = new Object();
  private final Set<HandshakeCompletedListener> listeners = new LinkedHashSet<>();
  private volatile DoppioTLS13Session session;

  // Filled once, after the host has authenticated the TLS connection.
  private boolean certificateRejected, sessionReused;
  private InputStream input;
  private String remoteChain, localChain, identifier, cipher, application;
  private native void handshake0(String[] suites, String[] protocols, boolean needClientAuth,
      boolean create, Object ticket) throws IOException;

  DoppioTLS13Socket(DoppioTLS13.Settings settings) throws IOException {
    this.settings = settings;
    DoppioTLS13.mark0(this);
  }

  @Override public void startHandshake() throws IOException {
    synchronized (negotiation) {
      if (isClosed() || !isConnected()) throw new SocketException("TLS socket is not connected");
      if (session != null) return;
      try {
        if (settings.protocols.length == 0 || settings.ciphers.length == 0)
          throw new SSLHandshakeException("No enabled TLS session");
        String host = getInetAddress().getHostAddress();
        DoppioTLS13Session offered = settings.client ? settings.sessions.claim(host,getPort(),settings.ciphers) : null;
        if (!settings.create && offered == null) throw new SSLHandshakeException("No resumable TLS session");
        handshake0(settings.ciphers,settings.alpn,settings.need,settings.create,
            offered == null ? null : offered.takeTicket());
        if (sessionReused) {
          offered.resumed(cipher);
          session = offered;
        } else {
          DoppioTLS13Session established = new DoppioTLS13Session(host,getPort(),cipher,identifier,remoteChain,localChain);
          settings.sessions.attach(established);
          session = established;
        }
      } catch (IOException error) {
        if (certificateRejected && error.getCause() == null)
          error.initCause(new java.security.cert.CertificateException("TLS peer certificate rejected"));
        close();
        throw error;
      }
      HandshakeCompletedListener[] snapshot;
      synchronized (listeners) {
        snapshot = listeners.toArray(new HandshakeCompletedListener[0]);
      }
      if (snapshot.length == 0) return;
      HandshakeCompletedEvent event = new HandshakeCompletedEvent(this,session);
      Thread notify = new Thread(() -> {
        for (HandshakeCompletedListener listener : snapshot) listener.handshakeCompleted(event);
      },"Doppio TLS notification");
      notify.setDaemon(true);
      notify.start();
    }
  }

  @Override public InputStream getInputStream() throws IOException {
    startHandshake();
    synchronized (negotiation) {
      if (input == null) {
        InputStream stream = super.getInputStream();
        input = !settings.client ? stream : new FilterInputStream(stream) {
          private void received() { settings.sessions.received(DoppioTLS13Socket.this,session); }
          @Override public int read() throws IOException {
            int result = in.read();
            received();
            return result;
          }
          @Override public int read(byte[] bytes, int start, int length) throws IOException {
            int result = in.read(bytes,start,length);
            if (length > 0) received();
            return result;
          }
          @Override public long skip(long count) throws IOException {
            long result = in.skip(count);
            if (count > 0) received();
            return result;
          }
        };
      }
      return input;
    }
  }

  @Override public OutputStream getOutputStream() throws IOException {
    startHandshake();
    return super.getOutputStream();
  }

  @Override public SSLSession getSession() {
    if (session == null) {
      try { startHandshake(); }
      catch (IOException failed) { return new DoppioTLS13Session(); }
    }
    return session;
  }

  @Override public SSLSession getHandshakeSession() { return null; }
  @Override public String getApplicationProtocol() { return session == null ? null : application; }
  @Override public String getHandshakeApplicationProtocol() { return null; }
  @Override public void addHandshakeCompletedListener(HandshakeCompletedListener listener) {
    if (listener == null) throw new IllegalArgumentException("Null listener");
    synchronized (listeners) { listeners.add(listener); }
  }
  @Override public void removeHandshakeCompletedListener(HandshakeCompletedListener listener) {
    synchronized (listeners) {
      if (!listeners.remove(listener)) throw new IllegalArgumentException("Listener not registered");
    }
  }
  @Override public String[] getSupportedCipherSuites() { return DoppioTLS13.CIPHERS.clone(); }
  @Override public String[] getEnabledCipherSuites() { return settings.ciphers.clone(); }
  @Override public void setEnabledCipherSuites(String[] values) {
    settings.ciphers = DoppioTLS13.Settings.checked(values,DoppioTLS13.CIPHERS);
  }
  @Override public String[] getSupportedProtocols() { return new String[]{DoppioTLS13.VERSION}; }
  @Override public String[] getEnabledProtocols() { return settings.protocols.clone(); }
  @Override public void setEnabledProtocols(String[] values) {
    settings.protocols = DoppioTLS13.Settings.checked(values,DoppioTLS13.VERSION);
  }
  @Override public SSLParameters getSSLParameters() { return settings.parameters(); }
  @Override public void setSSLParameters(SSLParameters params) { settings.configure(params); }
  @Override public boolean getUseClientMode() { return settings.client; }
  @Override public void setUseClientMode(boolean value) { settings.mode(value); }
  @Override public boolean getNeedClientAuth() { return settings.need; }
  @Override public void setNeedClientAuth(boolean value) { settings.auth(value); }
  @Override public boolean getWantClientAuth() { return false; }
  @Override public void setWantClientAuth(boolean value) { settings.want(value); }
  @Override public boolean getEnableSessionCreation() { return settings.create; }
  @Override public void setEnableSessionCreation(boolean value) { settings.create = value; }
}
