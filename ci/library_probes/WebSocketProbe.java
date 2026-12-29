package classes.modern_test;

import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.Arrays;
import java.util.concurrent.*;

public final class WebSocketProbe {
  private static final long TIMEOUT = 25;
  private static void check(boolean ok, String message) {
    if (!ok) throw new AssertionError(message);
  }

  private static <T> T await(CompletableFuture<T> result) throws Exception {
    return result.get(TIMEOUT,TimeUnit.SECONDS);
  }

  private static void failure(CompletableFuture<?> result, Class<?> type) throws Exception {
    try { await(result); throw new AssertionError("expected " + type); }
    catch (ExecutionException error) {
      if (!type.isInstance(error.getCause())) throw error;
    }
  }

  private static class Inbox implements WebSocket.Listener {
    final CompletableFuture<WebSocket> opened = new CompletableFuture<>();
    final CompletableFuture<String> text = new CompletableFuture<>();
    final CompletableFuture<byte[]> binary = new CompletableFuture<>();
    final CompletableFuture<Void> hold = new CompletableFuture<>();
    final CompletableFuture<String> closed = new CompletableFuture<>();
    final CompletableFuture<Throwable> failed = new CompletableFuture<>();
    final StringBuilder chars = new StringBuilder();
    final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    volatile int messages;
    volatile int errors;

    public void onOpen(WebSocket socket) { opened.complete(socket); }
    public CompletionStage<?> onText(WebSocket socket, CharSequence value, boolean last) {
      chars.append(value);
      if (last) { messages++; text.complete(chars.toString()); }
      else socket.request(1);
      return hold;
    }
    public CompletionStage<?> onBinary(WebSocket socket, ByteBuffer value, boolean last) {
      while (value.hasRemaining()) bytes.write(value.get());
      if (last) { messages++; binary.complete(bytes.toByteArray()); }
      else socket.request(1);
      return CompletableFuture.completedFuture(null);
    }
    public CompletionStage<?> onClose(WebSocket socket, int code, String reason) {
      closed.complete(code + "/" + reason);
      return null;
    }
    public void onError(WebSocket socket, Throwable error) {
      errors++;
      failed.complete(error);
      text.completeExceptionally(error);
      binary.completeExceptionally(error);
      closed.completeExceptionally(error);
    }
  }

  private static WebSocket open(HttpClient client, URI uri, Inbox listener) throws Exception {
    WebSocket.Builder builder = client.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(15));
    String[] rest = {"secondary"};
    builder.subprotocols("doppio.v1",rest);
    rest[0] = "bad token";
    WebSocket socket = await(builder.buildAsync(uri,listener));
    check(socket == await(listener.opened),"onOpen identity");
    check(socket.getSubprotocol().equals("doppio.v1"),"subprotocol " + socket.getSubprotocol());
    check(!socket.isInputClosed() && !socket.isOutputClosed(),"opened flags");
    return socket;
  }

  private static void transfer(HttpClient client, URI uri) throws Exception {
    Inbox inbox = new Inbox();
    WebSocket socket = open(client,uri,inbox);
    try {
      try { socket.request(0); throw new AssertionError("zero demand"); }
      catch (IllegalArgumentException expected) {}
      try { socket.request(-1); throw new AssertionError("negative demand"); }
      catch (IllegalArgumentException expected) {}
      failure(socket.sendClose(999,"bad"),IllegalArgumentException.class);
      failure(socket.sendClose(1000,"x".repeat(124)),IllegalArgumentException.class);
      failure(socket.sendPing(ByteBuffer.allocate(126)),IllegalArgumentException.class);
      failure(socket.sendPong(ByteBuffer.allocate(126)),IllegalArgumentException.class);
      System.out.println("validation=demand,code,reason,control-size");
      check(await(socket.sendText("local-",false)) == socket,"first text");
      check(await(socket.sendText("한글-🚀",true)) == socket,"last text");
      byte[] values = {77,0,1,-1,-128,127,42,99};
      ByteBuffer data = ByteBuffer.wrap(values,1,4);
      check(await(socket.sendBinary(data,false)) == socket && !data.hasRemaining(),"binary position");
      ByteBuffer tail = ByteBuffer.allocateDirect(2);
      tail.put(values,5,2).flip();
      check(await(socket.sendBinary(tail,true)) == socket && !tail.hasRemaining(),"direct position");
      Thread.sleep(80);
      check(inbox.messages == 0 && !inbox.failed.isDone(),"message before demand");
      socket.request(1);
      check(await(inbox.text).equals("local-한글-🚀"),"text bytes");
      Thread.sleep(80);
      check(inbox.messages == 1 && !inbox.binary.isDone(),"second message before demand");
      socket.request(1);
      check(Arrays.equals(await(inbox.binary), Arrays.copyOfRange(values,1,7)),"binary bytes");
      inbox.hold.complete(null);
      check(inbox.messages == 2,"message count");
      System.out.println("echo=subprotocol,unicode,binary,slices,demand=1+1");
      socket.request(Long.MAX_VALUE);
      socket.request(7);
      check(await(socket.sendClose(WebSocket.NORMAL_CLOSURE,"done")) == socket,"close future");
      String result = await(inbox.closed);
      check(socket.isInputClosed() && socket.isOutputClosed(),"closed flags");
      failure(socket.sendText("after",true),IOException.class);
      System.out.println("closed=" + result + ",both,late-send-denied");
    } finally {
      inbox.hold.complete(null);
      socket.abort();
    }
  }

  private static void listenerFailure(HttpClient client, URI uri, boolean stage) throws Exception {
    RuntimeException marker = new IllegalStateException("listener failure");
    Inbox inbox = new Inbox() {
      public CompletionStage<?> onText(WebSocket socket, CharSequence value, boolean last) {
        if (!stage) throw marker;
        if (value.toString().equals("next")) {
          text.complete("next");
          return null;
        }
        CompletableFuture<Void> failedStage = new CompletableFuture<>();
        failedStage.completeExceptionally(marker);
        return failedStage;
      }
    };
    WebSocket socket = open(client,uri,inbox);
    try {
      socket.request(1);
      await(socket.sendText(stage ? "stage" : "throw",true));
      if (stage) {
        socket.request(1);
        await(socket.sendText("next",true));
        check(await(inbox.text).equals("next") && inbox.errors == 0,"stage blocked callbacks");
        System.out.println("listener-stage=next-message");
      } else {
        Throwable error = await(inbox.failed);
        check(error == marker && inbox.errors == 1,"callback failure");
        System.out.println("listener-error=throw,once");
      }
    } finally { socket.abort(); }
  }

  private static void serverClose(HttpClient client, URI uri) throws Exception {
    CompletableFuture<String> closed = new CompletableFuture<>();
    WebSocket.Listener listener = new WebSocket.Listener() {
      final StringBuilder values = new StringBuilder();
      public CompletionStage<?> onText(WebSocket socket, CharSequence data, boolean last) {
        values.append(data);
        return WebSocket.Listener.super.onText(socket,data,last);
      }
      public CompletionStage<?> onClose(WebSocket socket, int status, String reason) {
        closed.complete(status + "/" + reason + "/" + values);
        return null;
      }
      public void onError(WebSocket socket, Throwable error) { closed.completeExceptionally(error); }
    };
    WebSocket socket = await(client.newWebSocketBuilder().buildAsync(uri,listener));
    try {
      check(socket.getSubprotocol().isEmpty(),"unexpected protocol");
      await(socket.sendText("default",true));
      String message = await(closed);
      check(message.equals("3001/remote/defaultfollow"),"peer close " + message);
      System.out.println("default=automatic-demand,peer-close");
    } finally { socket.abort(); }
  }

  private static void interrupted(HttpClient client, URI uri) throws Exception {
    Inbox inbox = new Inbox();
    WebSocket socket = open(client,uri,inbox);
    socket.abort();
    socket.abort();
    check(socket.isInputClosed() && socket.isOutputClosed(),"abort flags");
    failure(socket.sendBinary(ByteBuffer.wrap(new byte[]{1}),true),IOException.class);
    System.out.println("abort=both,late-send-denied");
  }

  public static void main(String... args) throws Exception {
    URI uri = URI.create(args[0]);
    try (HttpClient client = HttpClient.newHttpClient()) {
      if (!args[1].equals("native")) {
        URI denied = args[1].equals("denied") ? uri : uri.resolve("/other");
        System.setProperty("doppio.websocket.uri",denied.toString());
        Inbox unused = new Inbox();
        failure(client.newWebSocketBuilder().buildAsync(denied,unused),UnsupportedOperationException.class);
        check(!unused.opened.isDone() && !unused.failed.isDone(),"unexpected listener callback");
        if (args[1].equals("denied")) {
          System.out.println("websocket=denied");
          return;
        }
        failure(client.newWebSocketBuilder().header("X-Test","v").buildAsync(uri,unused),UnsupportedOperationException.class);
      }
      failure(client.newWebSocketBuilder().subprotocols("bad token").buildAsync(uri,new Inbox()),IllegalArgumentException.class);
      failure(client.newWebSocketBuilder().subprotocols("same","same").buildAsync(uri,new Inbox()),IllegalArgumentException.class);
      transfer(client,uri);
      listenerFailure(client,uri,false);
      listenerFailure(client,uri,true);
      interrupted(client,uri);
      serverClose(client,uri);
    }
  }
}
