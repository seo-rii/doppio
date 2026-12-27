package classes.modern_test;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

public final class TcpLoopbackProbe {
  private static void check(boolean ok, String message) {
    if (!ok) throw new AssertionError(message);
  }

  private static Socket connect(int port) throws IOException {
    Socket socket = new Socket();
    socket.connect(new InetSocketAddress("127.0.0.1", port), 5000);
    check(socket.isConnected() && socket.getPort()==port && socket.getLocalPort()>0, "connection");
    socket.setSoTimeout(15000);
    return socket;
  }

  private static Socket begin(int port, int command) throws IOException {
    Socket socket = connect(port);
    socket.getOutputStream().write(command);
    check(socket.getInputStream().read()==command, "server acknowledgment");
    return socket;
  }

  private static void transfer(int port) throws IOException {
    try (Socket socket = connect(port)) {
      InputStream input = socket.getInputStream();
      socket.setSoTimeout(150);
      check(socket.getSoTimeout()==150, "timeout option");
      try {
        input.read();
        throw new AssertionError("silent peer read returned");
      } catch (SocketTimeoutException expected) {}
      socket.setSoTimeout(15000);
      byte[] payload = new byte[32770];
      payload[1] = 'E';
      payload[2] = (byte)0xff;
      payload[16386] = (byte)0x80;
      payload[32768] = (byte)0x7f;
      socket.getOutputStream().write(payload,1,32768);
      socket.shutdownOutput();
      byte[] response = new byte[payload.length];
      int received = 0;
      while (received < 32768) {
        int n = input.read(response,1+received,32768-received);
        check(n>0, "premature EOF");
        received += n;
      }
      check(Arrays.equals(payload,response), "binary echo");
      check(input.read()==-1 && input.read()==-1 && input.available()==0, "EOF");
    }
  }

  private static void closeReader(int port) throws Exception {
    Socket socket = begin(port,'C');
    InputStream input = socket.getInputStream();
    CompletableFuture<Void> started = new CompletableFuture<>();
    CompletableFuture<Boolean> closed = new CompletableFuture<>();
    Thread reader = Thread.startVirtualThread(()->{
      started.complete(null);
      try {
        input.read();
        closed.complete(false);
      } catch (SocketException expected) {
        closed.complete(true);
      } catch (Throwable error) {
        closed.completeExceptionally(error);
      }
    });
    started.get(15,TimeUnit.SECONDS);
    socket.close();
    socket.close();
    reader.join(15000);
    check(!reader.isAlive() && closed.get(15,TimeUnit.SECONDS) && socket.isClosed(), "close reader");
  }

  public static void main(String[] args) throws Exception {
    int port = Integer.parseInt(args[0]);
    int denied = Integer.parseInt(args[1]);
    if (!args[2].equals("native")) {
      // Changing a guest property cannot establish or widen a VM startup grant.
      System.setProperty("doppio.tcp.loopback","127.0.0.1:"+denied);
      try (Socket socket = connect(denied)) {
        throw new AssertionError("ungranted connection");
      } catch (IOException expected) {}
      if (args[2].equals("disabled")) {
        System.out.println("TCP disabled");
        return;
      }
    }
    transfer(port);
    closeReader(port);
    // Keep one idle socket and one pending read alive when the VM halts.
    Socket idle = begin(port,'I');
    Socket reading = begin(port,'H');
    CompletableFuture<Void> started = new CompletableFuture<>();
    Thread.startVirtualThread(()->{
      try {
        started.complete(null);
        reading.getInputStream().read();
      } catch (IOException error) { throw new AssertionError(error); }
    });
    started.get(15,TimeUnit.SECONDS);
    check(idle.isConnected(), "idle");
    System.out.println("TCP | timeout | binary | EOF | close | halt");
    System.out.flush();
    Runtime.getRuntime().halt(0);
  }
}
