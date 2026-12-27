package classes.modern_test;

import java.io.*;
import java.net.URI;
import java.net.UnixDomainSocketAddress;
import java.net.http.*;
import java.nio.file.Path;
import java.util.Optional;
import javax.net.ssl.SSLSession;

public final class AddressValues {
  static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
  }

  static Object copy(Object value) throws Exception {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (ObjectOutputStream out = new ObjectOutputStream(bytes)) { out.writeObject(value); }
    try (ObjectInputStream in = new ObjectInputStream(new ByteArrayInputStream(bytes.toByteArray()))) {
      return in.readObject();
    }
  }

  static class Response implements HttpResponse<String> {
    public int statusCode() { return 403; }
    public String body() { return "no upgrade"; }
    public HttpRequest request() { return null; }
    public Optional<HttpResponse<String>> previousResponse() { return Optional.empty(); }
    public HttpHeaders headers() { return null; }
    public Optional<SSLSession> sslSession() { return Optional.empty(); }
    public URI uri() { return null; }
    public HttpClient.Version version() { return HttpClient.Version.HTTP_1_1; }
  }

  public static void main(String[] args) throws Exception {
    Path path = Path.of("relative","..","socket");
    UnixDomainSocketAddress address = UnixDomainSocketAddress.of(path);
    check(address.getPath()==path && address.toString().equals(path.toString()), "path identity");
    check(address.equals(UnixDomainSocketAddress.of(path.toString())), "equality");
    check(!address.equals(UnixDomainSocketAddress.of("socket")) && !address.equals(null), "literal path");
    check(address.hashCode() == path.hashCode(), "hash");
    check(UnixDomainSocketAddress.of("").toString().isEmpty(), "unnamed");
    check(address.equals(copy(address)), "serialized pathname");
    try { UnixDomainSocketAddress.of((String)null); throw new AssertionError("null name"); }
    catch (NullPointerException expected) {}
    try { UnixDomainSocketAddress.of((Path)null); throw new AssertionError("null path"); }
    catch (NullPointerException expected) {}

    HttpTimeoutException timeout = new HttpConnectTimeoutException("connect");
    check("connect".equals(timeout.getMessage()), "timeout");
    Response response = new Response();
    WebSocketHandshakeException error = new WebSocketHandshakeException(response);
    check(error.getResponse()==response && error.getMessage()==null, "handshake");
    check(error.initCause(timeout)==error && error.getCause()==timeout, "cause");
    try { error.initCause(null); throw new AssertionError("cause twice"); }
    catch (IllegalStateException expected) {}
    check(new WebSocketHandshakeException(null).getResponse()==null, "missing response");
    WebSocketHandshakeException restored = (WebSocketHandshakeException)copy(error);
    check(restored.getResponse()==null && restored.getCause() instanceof HttpConnectTimeoutException, "transient response");
    System.out.println("VALUES|unix address|serialization|timeout|handshake");
  }
}
