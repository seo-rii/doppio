package classes.modern_test;

import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.KeyStore;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.*;

public final class TlsLoopbackProbe {
  private static boolean modern, node, mutual;
  private static String PROTOCOL = "TLSv1.2";
  private static String CIPHER = "TLS_DHE_RSA_WITH_AES_128_GCM_SHA256";
  private static final int TIMEOUT = 60000;

  private static void check(boolean ok, String reason) {
    if (!ok) throw new AssertionError(reason);
  }

  private static KeyStore load(Path path, char[] password) throws Exception {
    KeyStore store = KeyStore.getInstance("JKS");
    try (InputStream stream = Files.newInputStream(path)) { store.load(stream,password); }
    return store;
  }

  // Every run uses a disposable key pair and CA. No global provider or
  // default trust-store settings are changed in either VM.
  private static SSLContext context(Path material, boolean unrelatedCA, boolean configured) throws Exception {
    if (modern && node) {
      SSLContext host = SSLContext.getInstance(PROTOCOL);
      check("DoppioTLS13".equals(host.getProvider().getName()),"provider");
      check(System.getProperty("doppio.tls13.profile") == null,"configuration exposed");
      try {
        host.init(null,new TrustManager[0],null);
        throw new AssertionError("guest trust not rejected");
      } catch (java.security.KeyManagementException expected) {}
      host.init(null,null,null);
      return host;
    }
    char[] password = "local-fixture".toCharArray();
    KeyManagerFactory keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
    keys.init(load(material.resolve("identity.jks"),password),password);
    TrustManagerFactory trust = TrustManagerFactory.getInstance("PKIX");
    trust.init(load(material.resolve(unrelatedCA ? "unrelated.jks" : "trusted.jks"),password));
    Arrays.fill(password,'\0');
    SSLContext context = SSLContext.getInstance(PROTOCOL);
    context.init(configured ? keys.getKeyManagers() : new KeyManager[0],trust.getTrustManagers(),null);
    return context;
  }

  private static void handshake(SSLSocket socket, boolean client, String rejection) throws Exception {
    socket.setSoTimeout("timeout".equals(rejection) ? 2500 : TIMEOUT);
    SSLParameters settings = socket.getSSLParameters();
    settings.setProtocols(new String[]{PROTOCOL});
    settings.setCipherSuites(new String[]{CIPHER});
    if (client) settings.setEndpointIdentificationAlgorithm("HTTPS");
    else settings.setNeedClientAuth(true);
    if (modern) {
      String[] offers = "alpn".equals(rejection) ? new String[]{"unsupported"} : new String[]{"h2","http/1.1"};
      settings.setApplicationProtocols(offers);
      offers[0] = "changed";
    }
    socket.setSSLParameters(settings);
    if (modern) {
      check(socket.getApplicationProtocol() == null,"ALPN before handshake");
      check(!socket.getSSLParameters().getApplicationProtocols()[0].equals("changed"),"ALPN snapshot");
    }

    CompletableFuture<HandshakeCompletedEvent> complete = new CompletableFuture<>();
    HandshakeCompletedListener listener = event -> complete.complete(event);
    socket.addHandshakeCompletedListener(listener);
    try {
      socket.startHandshake();
    } catch (SocketTimeoutException error) {
      if (!"timeout".equals(rejection)) throw error;
      check(!complete.isDone(),"unexpected timed-out handshake event");
      System.out.println("rejected=timeout");
      return;
    } catch (SSLHandshakeException error) {
      if (rejection == null || rejection.equals("timeout")) throw error;
      Throwable cause = error;
      while (cause != null && !(cause instanceof CertificateException)) cause = cause.getCause();
      if (cause == null && !rejection.equals("client-auth") && !rejection.equals("alpn")) throw error;
      check(!complete.isDone(),"unexpected handshake event");
      System.out.println("rejected=" + rejection);
      return;
    }
    check(rejection == null,"invalid peer accepted");
    HandshakeCompletedEvent event = complete.get(15,TimeUnit.SECONDS);
    socket.removeHandshakeCompletedListener(listener);
    SSLSession session = socket.getSession();
    check(event.getSocket() == socket && event.getSession() == session,"listener session");
    check(session.isValid() && PROTOCOL.equals(session.getProtocol()),"protocol");
    check(CIPHER.equals(session.getCipherSuite()) && CIPHER.equals(event.getCipherSuite()),"cipher");
    check(session.getPeerPort() == socket.getPort() && session.getId().length > 0,"peer metadata");
    check(session.getCreationTime() > 0 && session.getPacketBufferSize() > 0 && session.getApplicationBufferSize() > 0,
        "session metadata");
    X509Certificate peer = (X509Certificate)session.getPeerCertificates()[0];
    peer.checkValidity();
    check(peer.getSubjectX500Principal().equals(session.getPeerPrincipal()),"peer principal");
    check(peer.getSubjectX500Principal().getName().equals("CN=LoopbackPeer"),"peer identity");
    if (modern) {
      check(session.getPeerCertificates().length == 2,"peer chain");
      X509Certificate issuer = (X509Certificate)session.getPeerCertificates()[1];
      check(issuer.getSubjectX500Principal().getName().equals("CN=trusted-test-ca") &&
          issuer.getSubjectX500Principal().equals(peer.getIssuerX500Principal()),"peer issuer");
      check(session.getPeerHost().equals(socket.getInetAddress().getHostAddress()),"peer address");
      check(java.util.Objects.equals(session.getLocalPrincipal(),event.getLocalPrincipal()),"listener principal");
    }
    if (mutual) {
      check(session.getLocalCertificates().length > 0 && session.getLocalPrincipal().getName().equals("CN=JavaFixture"),"mutual TLS");
      if (modern) {
        check(session.getLocalCertificates().length == 2,"local chain");
        check(((X509Certificate)session.getLocalCertificates()[1]).getSubjectX500Principal().getName()
            .equals("CN=trusted-test-ca"),"local issuer");
        session.getLocalCertificates()[0] = null;
        check(session.getLocalCertificates()[0] != null,"local certificate array exposed");
      }
    } else {
      check(session.getLocalCertificates() == null && session.getLocalPrincipal() == null,"unexpected client identity");
    }
    byte[] id = session.getId();
    id[0] ^= 1;
    check(id[0] != session.getId()[0],"session ID exposed");
    session.getPeerCertificates()[0] = null;
    check(session.getPeerCertificates()[0] != null,"certificate array exposed");
    session.putValue("probe","value");
    check("value".equals(session.getValue("probe")),"session value");
    session.removeValue("probe");
    check(session.getValue("probe") == null,"removed session value");
    System.out.println("handshake=" + session.getProtocol() + "/" + session.getCipherSuite());
    System.out.println("session=listener,verified-peer," + (mutual ? "mutual-auth" : "server-auth") + ",metadata");

    if (modern) {
      check("http/1.1".equals(socket.getApplicationProtocol()),"ALPN result");
      check(socket.getHandshakeApplicationProtocol() == null,"completed negotiation");
      check(session == socket.getSession(),"session identity");
      byte[] request = ("GET /verified HTTP/1.1\r\nHost: " + (client ? host(socket.getInetAddress()) :
          host(socket.getLocalAddress())) + "\r\nConnection: close\r\n\r\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII);
      byte[] response = "HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nverified"
          .getBytes(java.nio.charset.StandardCharsets.US_ASCII);
      byte[] actual = new byte[client ? response.length : request.length];
      DataInputStream input = new DataInputStream(socket.getInputStream());
      OutputStream output = socket.getOutputStream();
      if (client) { output.write(request); output.flush(); }
      input.readFully(actual);
      check(Arrays.equals(actual,client ? response : request),"HTTP bytes");
      if (!client) { output.write(response); output.flush(); }
      System.out.println("alpn=http/1.1,request,response");
      return;
    }
    byte[] challenge = new byte[513];
    for (int i = 0; i < challenge.length; i++) challenge[i] = (byte)(i*91+7);
    byte[] received = new byte[challenge.length];
    DataInputStream input = new DataInputStream(socket.getInputStream());
    OutputStream output = socket.getOutputStream();
    if (client) {
      output.write(challenge);
      output.flush();
      input.readFully(received);
    } else {
      input.readFully(received);
      output.write(received);
      output.flush();
    }
    check(Arrays.equals(received,challenge),"TLS application bytes");
    System.out.println("binary=513");
  }

  private static String host(InetAddress address) {
    return address instanceof Inet6Address ? "[::1]" : "127.0.0.1";
  }

  public static void main(String[] args) throws Exception {
    InetAddress literal = InetAddress.getByName(args[0]);
    int port = Integer.parseInt(args[1]);
    String mode = args[2];
    mutual = !mode.equals("server-auth") && !mode.equals("configured-unused");
    modern = args.length > 4;
    node = modern && args[4].equals("node");
    if (modern) {
      PROTOCOL = "TLSv1.3";
      CIPHER = "TLS_AES_128_GCM_SHA256";
      if (node && mode.equals("disabled")) {
        System.setProperty("doppio.tls13.profile",args[3]);
        try { SSLContext.getInstance(PROTOCOL); throw new AssertionError("enabled via guest property"); }
        catch (java.security.NoSuchAlgorithmException expected) { System.out.println("tls=disabled"); }
        return;
      }
    }
    SSLContext context = context(Path.of(args[3]),mode.equals("trust"),!mode.equals("server-auth"));
    InetSocketAddress endpoint = new InetSocketAddress(literal,port);
    if (modern && node) {
      // A TLS profile alone never authorizes a plaintext connection or a
      // plaintext listener, even for precisely the granted endpoint.
      if (port > 0) {
        try (Socket raw = new Socket()) {
          raw.connect(endpoint,3000);
          throw new AssertionError("plaintext connect enabled");
        } catch (SocketException expected) {}
      } else {
        try (ServerSocket raw = new ServerSocket()) {
          raw.bind(endpoint);
          throw new AssertionError("plaintext bind enabled");
        } catch (SocketException expected) {}
      }
    }
    if (mode.equals("server") || mode.equals("client-auth")) {
      try (SSLServerSocket listener = (SSLServerSocket)context.getServerSocketFactory().createServerSocket()) {
        listener.setNeedClientAuth(true);
        if (modern) {
          SSLParameters config = listener.getSSLParameters();
          config.setApplicationProtocols(new String[]{"http/1.1"});
          listener.setSSLParameters(config);
          if (node) {
            try { listener.setNeedClientAuth(false); throw new AssertionError("host policy changed"); }
            catch (IllegalArgumentException expected) {}
          }
        }
        listener.bind(endpoint);
        listener.setSoTimeout(TIMEOUT);
        check(listener.getInetAddress().equals(literal),"bind address");
        System.out.println("ready=" + listener.getLocalPort());
        System.out.flush();
        try (SSLSocket peer = (SSLSocket)listener.accept()) {
          check(peer.getInetAddress().equals(literal),"remote address");
          if (modern) check(Arrays.equals(peer.getSSLParameters().getApplicationProtocols(),
              new String[]{"http/1.1"}),"accepted socket did not inherit ALPN");
          handshake(peer,false,mode.equals("server") ? null : mode);
        }
      }
    } else {
      try (SSLSocket socket = (SSLSocket)context.getSocketFactory().createSocket()) {
        if (mode.equals("denied")) {
          try { socket.connect(endpoint,5000); throw new AssertionError("unauthorized endpoint"); }
          catch (SocketException expected) {}
          try (SSLServerSocket listener = (SSLServerSocket)context.getServerSocketFactory().createServerSocket()) {
            listener.bind(new InetSocketAddress(literal,0));
            throw new AssertionError("unauthorized listener");
          } catch (SocketException expected) {}
          System.out.println("tls=denied");
          return;
        }
        socket.connect(endpoint,10000);
        handshake(socket,true,mode.equals("client") || !mutual ? null : mode);
      }
    }
  }
}
