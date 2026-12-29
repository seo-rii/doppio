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
  private static final String PROTOCOL = "TLSv1.2";
  private static final String CIPHER = "TLS_DHE_RSA_WITH_AES_128_GCM_SHA256";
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
  private static SSLContext context(Path material, boolean unrelatedCA) throws Exception {
    char[] password = "local-fixture".toCharArray();
    KeyManagerFactory keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
    keys.init(load(material.resolve("identity.jks"),password),password);
    TrustManagerFactory trust = TrustManagerFactory.getInstance("PKIX");
    trust.init(load(material.resolve(unrelatedCA ? "unrelated.jks" : "trusted.jks"),password));
    Arrays.fill(password,'\0');
    SSLContext context = SSLContext.getInstance(PROTOCOL);
    context.init(keys.getKeyManagers(),trust.getTrustManagers(),null);
    return context;
  }

  private static void handshake(SSLSocket socket, boolean client, String rejection) throws Exception {
    socket.setSoTimeout(TIMEOUT);
    SSLParameters settings = socket.getSSLParameters();
    settings.setProtocols(new String[]{PROTOCOL});
    settings.setCipherSuites(new String[]{CIPHER});
    if (client) settings.setEndpointIdentificationAlgorithm("HTTPS");
    else settings.setNeedClientAuth(true);
    socket.setSSLParameters(settings);

    CompletableFuture<HandshakeCompletedEvent> complete = new CompletableFuture<>();
    HandshakeCompletedListener listener = event -> complete.complete(event);
    socket.addHandshakeCompletedListener(listener);
    try {
      socket.startHandshake();
    } catch (SSLHandshakeException error) {
      if (rejection == null) throw error;
      Throwable cause = error;
      while (cause != null && !(cause instanceof CertificateException)) cause = cause.getCause();
      if (cause == null && !rejection.equals("client-auth")) throw error;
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
    check(session.getLocalCertificates().length > 0 && session.getLocalPrincipal().getName().equals("CN=JavaFixture"),"mutual TLS");
    System.out.println("handshake=" + session.getProtocol() + "/" + session.getCipherSuite());
    System.out.println("session=listener,verified-peer,mutual-auth,metadata");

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

  public static void main(String[] args) throws Exception {
    InetAddress literal = InetAddress.getByName(args[0]);
    int port = Integer.parseInt(args[1]);
    String mode = args[2];
    SSLContext context = context(Path.of(args[3]),mode.equals("trust"));
    InetSocketAddress endpoint = new InetSocketAddress(literal,port);
    if (mode.equals("server") || mode.equals("client-auth")) {
      try (SSLServerSocket listener = (SSLServerSocket)context.getServerSocketFactory().createServerSocket()) {
        listener.setNeedClientAuth(true);
        listener.bind(endpoint);
        listener.setSoTimeout(TIMEOUT);
        check(listener.getInetAddress().equals(literal),"bind address");
        System.out.println("ready=" + listener.getLocalPort());
        System.out.flush();
        try (SSLSocket peer = (SSLSocket)listener.accept()) {
          check(peer.getInetAddress().equals(literal),"remote address");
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
        handshake(socket,true,mode.equals("client") ? null : mode);
      }
    }
  }
}
