package javax.net.ssl;

import java.io.IOException;
import java.net.*;
import java.security.*;
import java.util.*;

/** A separate, opt-in JCA provider for TLSv1.3 stream sockets only. */
public final class DoppioTLS13 extends SSLContextSpi {
  static final String VERSION = "TLSv1.3";
  static final String[] CIPHERS = {"TLS_AES_256_GCM_SHA384","TLS_AES_128_GCM_SHA256","TLS_CHACHA20_POLY1305_SHA256"};
  private static native boolean enabled0();
  static native void mark0(Object socket) throws SocketException;
  static native boolean requireClientAuth0();
  static native String ticket0(Object socket, Object handle);
  private final DoppioTLS13Session.Context clients = new DoppioTLS13Session.Context(true);
  private final DoppioTLS13Session.Context servers = new DoppioTLS13Session.Context(false);
  private boolean initialized;

  static synchronized void install(String protocol) {
    if (!VERSION.equalsIgnoreCase(protocol) || !enabled0() || Security.getProvider("DoppioTLS13") != null) return;
    Security.addProvider(new Provider("DoppioTLS13", 1.0, "Loopback TLS 1.3 sockets on Linux Node") {{
      put("SSLContext." + VERSION,DoppioTLS13.class.getName());
    }});
  }

  @Override protected void engineInit(KeyManager[] keys, TrustManager[] trust, SecureRandom random)
      throws KeyManagementException {
    if (!enabled0() || keys != null || trust != null || random != null)
      throw new KeyManagementException("TLS 1.3 accepts only host-managed trust, identities and randomness");
    initialized = true;
  }

  private void checkInit() {
    if (!initialized) throw new IllegalStateException("SSLContext is not initialized");
  }
  @Override protected SSLSocketFactory engineGetSocketFactory() {
    checkInit();
    return new Clients();
  }
  @Override protected SSLServerSocketFactory engineGetServerSocketFactory() {
    checkInit();
    return new Servers();
  }
  @Override protected SSLParameters engineGetDefaultSSLParameters() {
    checkInit();
    return new Settings(true,clients).parameters();
  }
  @Override protected SSLParameters engineGetSupportedSSLParameters() { return engineGetDefaultSSLParameters(); }
  @Override protected SSLEngine engineCreateSSLEngine() {
    throw new UnsupportedOperationException("TLS 1.3 requires a granted host socket");
  }
  @Override protected SSLEngine engineCreateSSLEngine(String host, int port) { return engineCreateSSLEngine(); }
  @Override protected SSLSessionContext engineGetServerSessionContext() { return servers; }
  @Override protected SSLSessionContext engineGetClientSessionContext() { return clients; }

  static final class Settings {
    final boolean client;
    final DoppioTLS13Session.Context sessions;
    String[] ciphers = CIPHERS.clone();
    String[] protocols = {VERSION};
    String[] alpn = {};
    boolean need, create = true;

    Settings(boolean client, DoppioTLS13Session.Context sessions) {
      this.sessions = sessions;
      this.client = client;
      this.need = !client && requireClientAuth0();
    }

    Settings(Settings original) {
      sessions = original.sessions;
      client = original.client;
      ciphers = original.ciphers.clone();
      protocols = original.protocols.clone();
      alpn = original.alpn.clone();
      need = original.need;
      create = original.create;
    }

    void mode(boolean useClient) {
      if (useClient != client) throw new IllegalArgumentException("Role fixed by the host grant");
    }

    void auth(boolean required) {
      if (!client && !required && requireClientAuth0())
        throw new IllegalArgumentException("The host requires a client certificate");
      need = required;
    }

    void want(boolean value) {
      if (value) throw new UnsupportedOperationException("Use mandatory client authentication");
      auth(false);
    }

    static String[] checked(String[] supplied, String... supported) {
      if (supplied == null) throw new IllegalArgumentException("Null list");
      String[] copy = supplied.clone();
      for (String item : copy) if (!Arrays.asList(supported).contains(item))
        throw new IllegalArgumentException("Unsupported TLS 1.3 value");
      return copy;
    }

    SSLParameters parameters() {
      SSLParameters result = new SSLParameters(ciphers.clone(),protocols.clone());
      result.setApplicationProtocols(alpn.clone());
      if (client) result.setEndpointIdentificationAlgorithm("HTTPS");
      if (need) result.setNeedClientAuth(true);
      return result;
    }

    void configure(SSLParameters params) {
      String identification = params.getEndpointIdentificationAlgorithm();
      if (identification != null && !identification.isEmpty() && !(client && "HTTPS".equalsIgnoreCase(identification)))
        throw new IllegalArgumentException("Only HTTPS endpoint identification is supported");
      if (params.getAlgorithmConstraints() != null || params.getServerNames() != null ||
          params.getSNIMatchers() != null || params.getWantClientAuth() || params.getUseCipherSuitesOrder())
        throw new UnsupportedOperationException("Unsupported TLS 1.3 parameters");
      String[] offered = params.getApplicationProtocols();
      if (offered == null) offered = new String[0];
      for (String entry : offered) {
        if (entry.isEmpty() || entry.length() > 255) throw new IllegalArgumentException("ALPN length");
        for (int i=0;i<entry.length();i++) {
          char c = entry.charAt(i);
          if (c < 33 || c > 126) throw new IllegalArgumentException("ALPN requires visible ASCII");
        }
      }
      String[] suites = params.getCipherSuites() == null ? ciphers : checked(params.getCipherSuites(),CIPHERS);
      String[] versions = params.getProtocols() == null ? protocols : checked(params.getProtocols(),VERSION);
      auth(params.getNeedClientAuth());
      alpn = offered.clone();
      ciphers = suites;
      protocols = versions;
    }
  }

  private final class Clients extends SSLSocketFactory {
    @Override public String[] getDefaultCipherSuites() { return CIPHERS.clone(); }
    @Override public String[] getSupportedCipherSuites() { return CIPHERS.clone(); }
    @Override public Socket createSocket() throws IOException { return new DoppioTLS13Socket(new Settings(true,clients)); }
    @Override public Socket createSocket(Socket socket, String name, int port, boolean close) throws IOException {
      throw new SocketException("TLS 1.3 requires its own grant and unlayered socket");
    }
    @Override public Socket createSocket(String host, int port) throws IOException {
      return createSocket(InetAddress.getByName(host),port);
    }
    @Override public Socket createSocket(String host, int port, InetAddress local, int localPort) throws IOException {
      return createSocket(InetAddress.getByName(host),port,local,localPort);
    }
    @Override public Socket createSocket(InetAddress remote, int port) throws IOException {
      return createSocket(remote,port,null,0);
    }
    @Override public Socket createSocket(InetAddress remote, int port, InetAddress local, int localPort) throws IOException {
      if (local != null || localPort != 0) throw new SocketException("Explicit local bind unavailable");
      Socket socket = createSocket();
      try {
        socket.connect(new InetSocketAddress(Objects.requireNonNull(remote),port));
        return socket;
      } catch (IOException | RuntimeException failure) {
        socket.close();
        throw failure;
      }
    }
  }

  private final class Servers extends SSLServerSocketFactory {
    @Override public String[] getDefaultCipherSuites() { return CIPHERS.clone(); }
    @Override public String[] getSupportedCipherSuites() { return CIPHERS.clone(); }
    @Override public ServerSocket createServerSocket() throws IOException { return new Listener(); }
    @Override public ServerSocket createServerSocket(int port) throws IOException { return createServerSocket(port,50); }
    @Override public ServerSocket createServerSocket(int port, int backlog) throws IOException {
      throw new SocketException("An explicit loopback address is required");
    }
    @Override public ServerSocket createServerSocket(int port, int backlog, InetAddress local) throws IOException {
      ServerSocket socket = createServerSocket();
      try {
        socket.bind(new InetSocketAddress(Objects.requireNonNull(local),port),backlog);
        return socket;
      } catch (IOException | RuntimeException failure) {
        socket.close();
        throw failure;
      }
    }
  }

  private final class Listener extends SSLServerSocket {
    private final Settings settings = new Settings(false,servers);
    Listener() throws IOException { mark0(this); }
    @Override public Socket accept() throws IOException {
      if (isClosed() || !isBound()) throw new SocketException("Listener unavailable");
      DoppioTLS13Socket peer = new DoppioTLS13Socket(new Settings(settings));
      try {
        implAccept(peer);
        return peer;
      } catch (IOException | RuntimeException error) {
        peer.close();
        throw error;
      }
    }
    @Override public String[] getEnabledCipherSuites() { return settings.ciphers.clone(); }
    @Override public String[] getSupportedCipherSuites() { return CIPHERS.clone(); }
    @Override public void setEnabledCipherSuites(String[] values) { settings.ciphers = Settings.checked(values,CIPHERS); }
    @Override public String[] getEnabledProtocols() { return settings.protocols.clone(); }
    @Override public String[] getSupportedProtocols() { return new String[]{VERSION}; }
    @Override public void setEnabledProtocols(String[] values) { settings.protocols = Settings.checked(values,VERSION); }
    @Override public SSLParameters getSSLParameters() { return settings.parameters(); }
    @Override public void setSSLParameters(SSLParameters params) { settings.configure(params); }
    @Override public boolean getUseClientMode() { return false; }
    @Override public void setUseClientMode(boolean value) { settings.mode(value); }
    @Override public boolean getNeedClientAuth() { return settings.need; }
    @Override public void setNeedClientAuth(boolean value) { settings.auth(value); }
    @Override public boolean getWantClientAuth() { return false; }
    @Override public void setWantClientAuth(boolean value) { settings.want(value); }
    @Override public boolean getEnableSessionCreation() { return settings.create; }
    @Override public void setEnableSessionCreation(boolean value) { settings.create = value; }
  }
}
