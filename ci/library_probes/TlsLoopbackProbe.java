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

  private static void illegal(Runnable operation) {
    try { operation.run(); throw new AssertionError("illegal argument accepted"); }
    catch (IllegalArgumentException expected) {}
  }

  private static void contexts(SSLContext context) throws Exception {
    SSLSessionContext client = context.getClientSessionContext(), server = context.getServerSessionContext();
    check(client != server && client == context.getClientSessionContext() &&
        server == context.getServerSessionContext(),"session contexts");
    check(client.getSessionTimeout() == 86400 && server.getSessionTimeout() == 86400 &&
        client.getSessionCacheSize() == 20480 && server.getSessionCacheSize() == 20480,"cache defaults");
    SSLContext separate = SSLContext.getInstance(PROTOCOL);
    SSLSessionContext before = separate.getClientSessionContext();
    check(before != client && !before.getIds().hasMoreElements(),"isolated context");
    before.setSessionTimeout(0);
    before.setSessionCacheSize(0);
    separate.init(null,null,null);
    check(before == separate.getClientSessionContext() && before.getSessionTimeout() == 0 &&
        before.getSessionCacheSize() == 0,"unlimited cache settings");
    client.setSessionTimeout(7200);
    client.setSessionCacheSize(16);
    illegal(() -> client.setSessionTimeout(-1));
    illegal(() -> client.setSessionCacheSize(-1));
    check(client.getSessionTimeout() == 7200 && client.getSessionCacheSize() == 16 &&
        server.getSessionTimeout() == 86400 && server.getSessionCacheSize() == 20480,"independent cache settings");
    try { client.getSession(null); throw new AssertionError("null ID"); }
    catch (NullPointerException expected) {}
    check(client.getSession(new byte[0]) == null && server.getSession(new byte[33]) == null,"unknown ID");
    check(!client.getIds().hasMoreElements() && !server.getIds().hasMoreElements(),"empty contexts");
  }

  private static final class Binding implements SSLSessionBindingListener {
    final SSLSession owner;
    final String label;
    final StringBuilder events;
    Binding(SSLSession owner, String label, StringBuilder events) {
      this.owner = owner;
      this.label = label;
      this.events = events;
    }
    private void record(String action, SSLSessionBindingEvent event) {
      check(event.getSession() == owner && event.getSource() == owner && event.getName().equals("test"),"binding event");
      Binding current = (Binding)owner.getValue("test");
      events.append(action).append(label).append(current == null ? "-" : current.label);
    }
    public void valueBound(SSLSessionBindingEvent event) { record("+",event); }
    public void valueUnbound(SSLSessionBindingEvent event) { record("-",event); }
  }

  private static void sessionMetadata(SSLContext context, SSLSession session, boolean client) {
    SSLSessionContext own = client ? context.getClientSessionContext() : context.getServerSessionContext();
    SSLSessionContext other = client ? context.getServerSessionContext() : context.getClientSessionContext();
    byte[] id = session.getId();
    check(id.length == 32 && session.getSessionContext() == own,"session owner");
    check(session.getLastAccessedTime() == session.getCreationTime(),"access time");
    check(session.getPacketBufferSize() == 16709 && session.getApplicationBufferSize() == 16676,"buffer bounds");
    check(other.getSession(id) == null && !other.getIds().hasMoreElements(),"opposite role cache");
    check(own.getSession(id) == (client ? session : null),"connection lookup");
    java.util.Enumeration<byte[]> ids = own.getIds();
    check(ids.hasMoreElements() == client,"connection enumeration");
    if (client) {
      byte[] entry = ids.nextElement();
      check(Arrays.equals(id,entry) && !ids.hasMoreElements(),"enumerated ID");
      entry[0] ^= 1;
      check(own.getSession(entry) == null && own.getSession(id) == session,"cache key isolation");
    }
    illegal(() -> session.putValue(null,"x"));
    illegal(() -> session.putValue("x",null));
    illegal(() -> session.getValue(null));
    illegal(() -> session.removeValue(null));
    StringBuilder log = new StringBuilder();
    Binding a = new Binding(session,"a",log), b = new Binding(session,"b",log);
    session.putValue("test",a);
    session.putValue("test",b);
    session.putValue("test",b);
    check(Arrays.equals(session.getValueNames(),new String[]{"test"}),"value names");
    session.removeValue("test");
    session.removeValue("test");
    check(log.toString().equals("+aa-ab+bb-bb+bb-b-") && session.getValueNames().length == 0,"binding order " + log);
  }

  private static void finishSession(SSLSocket socket, SSLSession session, boolean expire) throws Exception {
    SSLSessionContext owner = session.getSessionContext();
    byte[] id = session.getId();
    StringBuilder log = new StringBuilder();
    Binding value = new Binding(session,"z",log);
    session.putValue("test",value);
    if (expire) {
      Thread.sleep(1100);
      owner.setSessionTimeout(1);
      check(owner.getSession(id) == null && !session.isValid(),"expired session");
    }
    session.invalidate();
    session.invalidate();
    check(!session.isValid() && session.getSessionContext() == null && owner.getSession(id) == null,"invalidation");
    check(session == socket.getSession() && session.getValue("test") == value && log.toString().equals("+zz"),
        "session metadata retained");
    session.removeValue("test");
    check(log.toString().equals("+zz-z-"),"explicit unbind");
  }

  private static void handshake(SSLContext context, SSLSocket socket, boolean client, String rejection) throws Exception {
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
      sessionMetadata(context,session,client);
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
      finishSession(socket,session,!mutual && socket.getInetAddress() instanceof Inet4Address);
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

  // Keep the sockets open and inspect the initial sessions before reading
  // application data, which would also process post-handshake tickets in JSSE.
  private static void cacheEviction(SSLContext context, InetSocketAddress endpoint) throws Exception {
    SSLSessionContext cache = context.getClientSessionContext();
    cache.setSessionCacheSize(2);
    SSLSocket[] sockets = new SSLSocket[3];
    SSLSession[] sessions = new SSLSession[3];
    try {
      for (int i=0;i<3;i++) {
        SSLSocket socket = (SSLSocket)context.getSocketFactory().createSocket();
        sockets[i] = socket;
        socket.connect(endpoint,10000);
        socket.setSoTimeout(TIMEOUT);
        socket.setEnabledCipherSuites(new String[]{CIPHER});
        SSLParameters config = socket.getSSLParameters();
        config.setApplicationProtocols(new String[]{"http/1.1"});
        config.setEndpointIdentificationAlgorithm("HTTPS");
        socket.setSSLParameters(config);
        socket.startHandshake();
        sessions[i] = socket.getSession();
        check(cache.getSession(sessions[i].getId()) == sessions[i],"cached connection");
        if (i == 1) check(cache.getSession(sessions[0].getId()) == sessions[0],"refresh access order");
      }
      check(cache.getSession(sessions[1].getId()) == null,"evicted ID");
      check(sessions[1].isValid() && sessions[1].getSessionContext() == cache,"connection retained");
      check(cache.getSession(sessions[0].getId()) == sessions[0],"most recent ID retained");
      cache.setSessionCacheSize(1);
      check(cache.getSession(sessions[2].getId()) == null,"resize evicts oldest");
      check(cache.getSession(sessions[0].getId()) == sessions[0],"retained after resize");
      sessions[0].invalidate();
      check(!cache.getIds().hasMoreElements(),"clear on invalidate");
      System.out.println("cache=access,evict,resize,invalidate");
    } finally {
      for (SSLSocket socket : sockets) if (socket != null) socket.close();
    }
  }

  private static SSLSession exchange(SSLContext context, InetSocketAddress endpoint, boolean create) throws Exception {
    try (SSLSocket socket = (SSLSocket)context.getSocketFactory().createSocket()) {
      socket.setSoTimeout(TIMEOUT);
      socket.connect(endpoint,10000);
      socket.setEnabledCipherSuites(new String[]{CIPHER});
      SSLParameters config = socket.getSSLParameters();
      config.setApplicationProtocols(new String[]{"http/1.1"});
      config.setEndpointIdentificationAlgorithm("HTTPS");
      socket.setSSLParameters(config);
      socket.setEnableSessionCreation(create);
      check(socket.getEnableSessionCreation() == create,"session creation flag");
      socket.startHandshake();
      SSLSession session = socket.getSession();
      check(session.isValid() && session.getSessionContext() == context.getClientSessionContext(),"client session");
      check(PROTOCOL.equals(session.getProtocol()) && CIPHER.equals(session.getCipherSuite()) &&
          "http/1.1".equals(socket.getApplicationProtocol()),"negotiated parameters");
      check(session.getPeerPrincipal().getName().equals("CN=LoopbackPeer") &&
          session.getLocalPrincipal().getName().equals("CN=JavaFixture"),"mutual authentication");
      check(session.getPeerCertificates().length == 2 && session.getLocalCertificates().length == 2,"certificate chains");
      byte[] request = ("GET /verified HTTP/1.1\r\nHost: " + host(endpoint.getAddress()) +
          "\r\nConnection: close\r\n\r\n").getBytes("US-ASCII");
      byte[] expected = "HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nverified".getBytes("US-ASCII");
      socket.getOutputStream().write(request);
      socket.getOutputStream().flush();
      byte[] actual = new byte[expected.length];
      new DataInputStream(socket.getInputStream()).readFully(actual);
      check(Arrays.equals(expected,actual),"ticket exchange bytes");
      return session;
    }
  }

  private static void resume(SSLContext context, InetSocketAddress endpoint, Path material) throws Exception {
    SSLSessionContext cache = context.getClientSessionContext();
    SSLSession first = exchange(context,endpoint,true);
    Object marker = new Object();
    first.putValue("marker",marker);
    int tickets = 0;
    for (byte[] id : java.util.Collections.list(cache.getIds())) {
      SSLSession entry = cache.getSession(id);
      if (entry == first) continue;
      check(entry.getValue("marker") == marker && entry.getCreationTime() == first.getCreationTime(),
          "inherited ticket metadata");
      tickets++;
    }
    check(tickets > 0,"no ticket after read");
    SSLSession second = exchange(context,endpoint,false);
    check(second != first && second.getValue("marker") == marker &&
        second.getCreationTime() == first.getCreationTime() &&
        second.getLastAccessedTime() >= second.getCreationTime(),"resumed session state");
    check(cache.getSession(second.getId()) == null && cache.getSession(first.getId()) == first,
        "single-use ticket");
    first.invalidate();
    check(!second.isValid() && !cache.getIds().hasMoreElements(),"child invalidation");
    SSLSession fresh = exchange(context,endpoint,true);
    check(fresh.getValue("marker") == null,"invalidated session reused");
    Thread.sleep(1100);
    cache.setSessionTimeout(1);
    check(!cache.getIds().hasMoreElements() && !fresh.isValid(),"ticket expiration");
    cache.setSessionTimeout(86400);
    SSLSession next = exchange(context,endpoint,true);
    next.putValue("marker",marker);
    SSLSession independent = exchange(context(material,false,true),endpoint,true);
    check(independent.getValue("marker") == null,"cross-context ticket");
    check(exchange(context,endpoint,false).getValue("marker") == marker,"wrong context resumed");
    next.invalidate();
    try {
      exchange(context,endpoint,false);
      throw new AssertionError("no-ticket handshake succeeded");
    } catch (SSLHandshakeException expected) {}
    System.out.println("resume=ticket,reuse,consume,invalidate,expire,isolate,miss");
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
    if (modern && (mode.equals("client") || mode.equals("server"))) contexts(context);
    InetSocketAddress endpoint = new InetSocketAddress(literal,port);
    if (mode.equals("rotate")) {
      SSLSession first = exchange(context,endpoint,true);
      first.putValue("marker","old");
      SSLSession second = exchange(context,endpoint,true);
      check(second.getValue("marker") == null,"ticket was not declined");
      try {
        exchange(context,endpoint,true);
        throw new AssertionError("unverified replacement accepted");
      } catch (SSLHandshakeException expected) {
        Throwable cause = expected;
        while (cause != null && !(cause instanceof CertificateException)) cause = cause.getCause();
        if (cause == null) throw expected;
      }
      System.out.println("rotate=fresh,reverify,reject");
      return;
    }
    if (mode.equals("resume") || mode.equals("resume6")) {
      resume(context,endpoint,Path.of(args[3]));
      return;
    }
    if (mode.equals("cache")) {
      cacheEviction(context,endpoint);
      return;
    }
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
          handshake(context,peer,false,mode.equals("server") ? null : mode);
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
        handshake(context,socket,true,mode.equals("client") || !mutual ? null : mode);
      }
    }
  }
}
