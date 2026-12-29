package classes.modern_test;

import java.io.*;
import java.net.*;
import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** All network endpoints in this probe are numeric IPv4 loopback. */
public final class TcpServerProbe {
  private static final InetAddress LOCAL = InetAddress.getLoopbackAddress();

  private static void check(boolean ok, String message) {
    if (!ok) throw new AssertionError(message);
  }

  private static InetSocketAddress address(int port) {
    return new InetSocketAddress(LOCAL,port);
  }

  private static Socket connect(int port) throws IOException {
    Socket socket = new Socket();
    socket.connect(address(port),10000);
    socket.setSoTimeout(20000);
    return socket;
  }

  private static void denied(int port) throws Exception {
    System.setProperty("doppio.tcp.listen","127.0.0.1:" + port);
    try (ServerSocket server = new ServerSocket()) {
      try {
        server.bind(address(port));
        throw new AssertionError("accepted an ungranted listen endpoint");
      } catch (IOException expected) {
        check(!server.isBound(),"failed bind marked socket bound");
      }
    }
  }

  private static void ephemeral(boolean listenOnly) throws Exception {
    try (ServerSocket server = new ServerSocket(0,7,LOCAL)) {
      int port = server.getLocalPort();
      check(port > 0 && server.isBound() && !server.isClosed(),"ephemeral port");
      check(server.getInetAddress().equals(LOCAL) && server.getLocalSocketAddress().equals(address(port)),"ephemeral address");
      if (listenOnly) {
        System.setProperty("doppio.tcp.loopback","127.0.0.1:" + port);
        try (Socket forbidden = connect(port)) { throw new AssertionError("implicit client grant"); }
        catch (SocketException expected) { check(expected.getClass() == SocketException.class,"outbound attempted"); }
      }
      server.setSoTimeout(20);
      try { server.accept(); throw new AssertionError("no timeout"); }
      catch (SocketTimeoutException expected) {}
    }
    System.out.println("SERVER|ephemeral|loopback|timeout");
  }

  private static void options(ServerSocket server, int port) throws Exception {
    check(!server.isBound() && !server.isClosed() && server.getLocalPort() == -1,"unbound");
    try { server.accept(); throw new AssertionError("unbound accept"); }
    catch (SocketException expected) {}
    server.bind(address(port),8);
    check(server.isBound() && server.getLocalPort() == port && server.getInetAddress().equals(LOCAL),"bind");
    check(server.getLocalSocketAddress().equals(address(port)),"listener address");
    try { server.bind(address(port)); throw new AssertionError("bound twice"); }
    catch (SocketException expected) {}
    try (ServerSocket busy = new ServerSocket()) {
      try { busy.bind(address(port)); throw new AssertionError("duplicate listener"); }
      catch (BindException expected) { check(!busy.isBound(),"duplicate state"); }
    }
    try { server.setSoTimeout(-1); throw new AssertionError("negative timeout"); }
    catch (IllegalArgumentException expected) {}
    for (int timeout : new int[]{20,30}) {
      server.setSoTimeout(timeout);
      check(server.getSoTimeout() == timeout,"timeout getter");
      try { server.accept(); throw new AssertionError("unbounded accept"); }
      catch (SocketTimeoutException expected) {}
      check(!server.isClosed(),"accept timeout closed listener");
    }
    server.setSoTimeout(20000);
    System.out.println("SERVER|address|duplicate|timeout|retry");
  }

  private static void queued(ServerSocket server, int port) throws Exception {
    try (Socket one = connect(port); Socket two = connect(port)) {
      one.getOutputStream().write(17);
      two.getOutputStream().write(29);
      try (Socket first = server.accept(); Socket second = server.accept()) {
        check(first.getPort() == one.getLocalPort() && second.getPort() == two.getLocalPort(),"FIFO peers");
        for (Socket peer : new Socket[]{first,second}) {
          check(peer.isConnected() && peer.isBound() && !peer.isClosed(),"accepted state");
          check(peer.getInetAddress().equals(LOCAL) && peer.getLocalAddress().equals(LOCAL),"accepted address");
          check(peer.getLocalSocketAddress().equals(address(port)),"accepted local socket");
          check(peer.getRemoteSocketAddress().equals(address(peer.getPort())),"accepted remote socket");
          peer.setSoTimeout(5000);
        }
        check(first.getInputStream().read() == 17 && second.getInputStream().read() == 29,"queued bytes");
        first.setSoTimeout(30);
        try { first.getInputStream().read(); throw new AssertionError("no read timeout"); }
        catch (SocketTimeoutException expected) {}
        one.getOutputStream().write(255);
        first.setSoTimeout(5000);
        check(first.getInputStream().read() == 255,"accepted read recovered");
      }
    }
    System.out.println("SERVER|queued|peer-address|read-timeout");
  }

  private static void transfer(ServerSocket server, int port) throws Exception {
    byte[] message = new byte[65537];
    for (int i = 0; i < message.length; i++) message[i] = (byte)(i * 71 + 5);
    CompletableFuture<Void> ready = new CompletableFuture<>(), done = new CompletableFuture<>();
    Thread worker = Thread.startVirtualThread(() -> {
      try {
        ready.complete(null);
        try (Socket peer = server.accept()) {
          peer.setSoTimeout(20000);
          byte[] received = new byte[message.length];
          new DataInputStream(peer.getInputStream()).readFully(received);
          check(Arrays.equals(message,received),"worker binary");
          check(peer.getInputStream().read() == -1 && peer.getInputStream().read() == -1,"worker EOF");
          peer.getOutputStream().write(received);
          peer.shutdownOutput();
        }
        done.complete(null);
      } catch (Throwable failed) { done.completeExceptionally(failed); }
    });
    ready.get(20,TimeUnit.SECONDS);
    try (Socket client = connect(port)) {
      client.getOutputStream().write(message);
      client.shutdownOutput();
      byte[] echo = new byte[message.length];
      new DataInputStream(client.getInputStream()).readFully(echo);
      check(Arrays.equals(message,echo) && client.getInputStream().read() == -1,"echo and EOF");
    }
    done.get(20,TimeUnit.SECONDS);
    worker.join(20000);
    check(!worker.isAlive(),"worker still running");
    System.out.println("SERVER|virtual-worker|binary=65537|half-close|EOF");
  }

  private static void closeListener(ServerSocket server, int port) throws Exception {
    server.setSoTimeout(0);
    try (Socket client = connect(port); Socket peer = server.accept()) {
      CompletableFuture<Void> ready = new CompletableFuture<>(), done = new CompletableFuture<>();
      Thread worker = Thread.ofPlatform().daemon().start(() -> {
        try {
          ready.complete(null);
          server.accept();
          done.completeExceptionally(new AssertionError("accept returned after close"));
        } catch (SocketException expected) {
          done.complete(null);
        } catch (Throwable failed) { done.completeExceptionally(failed); }
      });
      ready.get(20,TimeUnit.SECONDS);
      Thread.sleep(35);
      server.close();
      server.close();
      done.get(20,TimeUnit.SECONDS);
      worker.join(20000);
      check(!worker.isAlive() && server.isClosed() && server.isBound(),"closed listener");
      check(server.getLocalPort() == port && server.getInetAddress().equals(LOCAL),"closed local address");
      try { server.accept(); throw new AssertionError("closed accept"); }
      catch (SocketException expected) {}
      peer.getOutputStream().write(41);
      check(client.getInputStream().read() == 41,"accepted socket closed with listener");
    }
    System.out.println("SERVER|close-wakes-accept|accepted-survives");
  }

  public static void main(String... args) throws Exception {
    check(LOCAL instanceof Inet4Address,"IPv4 loopback required");
    int port = Integer.parseInt(args[0]);
    switch (args[1]) {
      case "denied":
        denied(port);
        System.out.println("SERVER|denied");
        return;
      case "listen-only":
        denied(port);
        ephemeral(true);
        return;
      case "ephemeral":
        ephemeral(false);
        return;
      case "halt":
        ServerSocket idle = new ServerSocket(port,2,LOCAL);
        Thread.startVirtualThread(() -> {
          try { idle.accept(); throw new AssertionError("unexpected peer"); }
          catch (IOException failure) { throw new AssertionError(failure); }
        });
        Thread.sleep(30);
        System.out.println("SERVER|halt");
        System.out.flush();
        Runtime.getRuntime().halt(0);
        return;
      case "serve":
        try (ServerSocket server = new ServerSocket()) {
          options(server,port);
          queued(server,port);
          transfer(server,port);
          closeListener(server,port);
        }
        return;
      default: throw new IllegalArgumentException(args[1]);
    }
  }
}
