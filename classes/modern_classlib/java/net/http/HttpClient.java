package java.net.http;

import java.io.IOException;
import java.net.Authenticator;
import java.net.CookieHandler;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;

public abstract class HttpClient implements AutoCloseable {
  protected HttpClient() {}

  public static HttpClient newHttpClient() {
    return newBuilder().build();
  }

  public static Builder newBuilder() {
    return new ClientBuilder();
  }

  public abstract Optional<CookieHandler> cookieHandler();
  public abstract Optional<Duration> connectTimeout();
  public abstract Redirect followRedirects();
  public abstract Optional<ProxySelector> proxy();
  public abstract SSLContext sslContext();
  public abstract SSLParameters sslParameters();
  public abstract Optional<Authenticator> authenticator();
  public abstract Version version();
  public abstract Optional<Executor> executor();

  public abstract <T> HttpResponse<T> send(HttpRequest request, HttpResponse.BodyHandler<T> responseBodyHandler)
    throws IOException, InterruptedException;

  public abstract <T> CompletableFuture<HttpResponse<T>> sendAsync(
    HttpRequest request,
    HttpResponse.BodyHandler<T> responseBodyHandler);

  public abstract <T> CompletableFuture<HttpResponse<T>> sendAsync(
    HttpRequest request,
    HttpResponse.BodyHandler<T> responseBodyHandler,
    HttpResponse.PushPromiseHandler<T> pushPromiseHandler);

  public WebSocket.Builder newWebSocketBuilder() {
    return new WebSocketBuilder(this);
  }

  // Subclass defaults follow the Java 21 contract. The built-in client
  // tracks actual exchanges below and wakes waiters on termination.
  public void shutdown() {}
  public void shutdownNow() { shutdown(); }
  public boolean isTerminated() { return false; }
  public boolean awaitTermination(Duration duration) throws InterruptedException {
    Objects.requireNonNull(duration);
    return true;
  }
  public void close() {
    if (isTerminated()) return;
    shutdown();
    boolean interrupted = false;
    try {
      for (;;) {
        try {
          if (awaitTermination(Duration.ofDays(1))) return;
        } catch (InterruptedException e) {
          if (!interrupted) {
            interrupted = true;
            shutdownNow();
            if (isTerminated()) return;
          }
        }
      }
    } finally {
      if (interrupted) Thread.currentThread().interrupt();
    }
  }

  public enum Redirect {
    NEVER,
    ALWAYS,
    NORMAL
  }

  public enum Version {
    HTTP_1_1,
    HTTP_2
  }

  public static interface Builder {
    public static final ProxySelector NO_PROXY = NoProxySelector.INSTANCE;

    public Builder cookieHandler(CookieHandler cookieHandler);
    public Builder connectTimeout(Duration duration);
    public Builder sslContext(SSLContext sslContext);
    public Builder sslParameters(SSLParameters sslParameters);
    public Builder executor(Executor executor);
    public Builder followRedirects(Redirect policy);
    public Builder version(Version version);
    public Builder priority(int priority);
    public Builder proxy(ProxySelector proxySelector);
    public Builder authenticator(Authenticator authenticator);
    default Builder localAddress(InetAddress address) { throw new UnsupportedOperationException(); }
    public HttpClient build();
  }

  private static final class ClientBuilder implements Builder {
    private CookieHandler cookieHandler;
    private Duration connectTimeout;
    private Redirect redirect = Redirect.NEVER;
    private ProxySelector proxy;
    private SSLContext sslContext;
    private SSLParameters sslParameters = new SSLParameters();
    private Authenticator authenticator;
    private Version version = Version.HTTP_2;
    private Executor executor;
    private int priority = 1;
    private InetAddress localAddress;

    public Builder localAddress(InetAddress address) {
      localAddress = address;
      return this;
    }

    public Builder cookieHandler(CookieHandler cookieHandler) {
      this.cookieHandler = Objects.requireNonNull(cookieHandler);
      return this;
    }

    public Builder connectTimeout(Duration duration) {
      Objects.requireNonNull(duration);
      if (duration.isZero() || duration.isNegative()) {
        throw new IllegalArgumentException();
      }
      this.connectTimeout = duration;
      return this;
    }

    public Builder sslContext(SSLContext sslContext) {
      this.sslContext = Objects.requireNonNull(sslContext);
      return this;
    }

    public Builder sslParameters(SSLParameters sslParameters) {
      this.sslParameters = copySSLParameters(Objects.requireNonNull(sslParameters));
      return this;
    }

    public Builder executor(Executor executor) {
      this.executor = Objects.requireNonNull(executor);
      return this;
    }

    public Builder followRedirects(Redirect policy) {
      this.redirect = Objects.requireNonNull(policy);
      return this;
    }

    public Builder version(Version version) {
      this.version = Objects.requireNonNull(version);
      return this;
    }

    public Builder priority(int priority) {
      if (priority < 1 || priority > 256) {
        throw new IllegalArgumentException();
      }
      this.priority = priority;
      return this;
    }

    public Builder proxy(ProxySelector proxySelector) {
      this.proxy = Objects.requireNonNull(proxySelector);
      return this;
    }

    public Builder authenticator(Authenticator authenticator) {
      this.authenticator = Objects.requireNonNull(authenticator);
      return this;
    }

    public HttpClient build() {
      return new BuiltHttpClient(this);
    }
  }

  private static final class BuiltHttpClient extends HttpClient {
    private final CookieHandler cookieHandler;
    private final Duration connectTimeout;
    private final Redirect redirect;
    private final ProxySelector proxy;
    private final SSLContext sslContext;
    private final SSLParameters sslParameters;
    private final Authenticator authenticator;
    private final Version version;
    private final Executor executor;
    private final int priority;
    private final InetAddress localAddress;
    private final Set<CompletableFuture<?>> pending = new HashSet<>();
    private boolean stopping;

    private BuiltHttpClient(ClientBuilder builder) {
      this.cookieHandler = builder.cookieHandler;
      this.connectTimeout = builder.connectTimeout;
      this.redirect = builder.redirect;
      this.proxy = builder.proxy;
      if (builder.sslContext == null) {
        try {
          this.sslContext = SSLContext.getDefault();
        } catch (NoSuchAlgorithmException e) {
          throw new RuntimeException(e);
        }
      } else {
        this.sslContext = builder.sslContext;
      }
      this.sslParameters = copySSLParameters(builder.sslParameters);
      this.authenticator = builder.authenticator;
      this.version = builder.version;
      this.executor = builder.executor;
      this.priority = builder.priority;
      this.localAddress = builder.localAddress;
    }

    public Optional<CookieHandler> cookieHandler() {
      return Optional.ofNullable(cookieHandler);
    }

    public Optional<Duration> connectTimeout() {
      return Optional.ofNullable(connectTimeout);
    }

    public Redirect followRedirects() {
      return redirect;
    }

    public Optional<ProxySelector> proxy() {
      return Optional.ofNullable(proxy);
    }

    public SSLContext sslContext() {
      return sslContext;
    }

    public SSLParameters sslParameters() {
      return copySSLParameters(sslParameters);
    }

    public Optional<Authenticator> authenticator() {
      return Optional.ofNullable(authenticator);
    }

    public Version version() {
      return version;
    }

    public Optional<Executor> executor() {
      return Optional.ofNullable(executor);
    }

    private synchronized void finished(CompletableFuture<?> exchange) {
      pending.remove(exchange);
      if (isTerminated()) notifyAll();
    }

    public synchronized void shutdown() {
      stopping = true;
      if (pending.isEmpty()) notifyAll();
    }

    public void shutdownNow() {
      List<CompletableFuture<?>> active;
      synchronized (this) {
        shutdown();
        active = new ArrayList<>(pending);
      }
      for (CompletableFuture<?> task : active) task.cancel(true);
    }

    public synchronized boolean isTerminated() {
      return stopping && pending.isEmpty();
    }

    public synchronized boolean awaitTermination(Duration duration) throws InterruptedException {
      Objects.requireNonNull(duration);
      if (duration.isNegative() || duration.isZero()) return isTerminated();
      long remaining;
      try { remaining = duration.toNanos(); }
      catch (ArithmeticException overflow) { remaining = Long.MAX_VALUE; }
      while (!isTerminated()) {
        if (remaining <= 0) return false;
        long before = System.nanoTime();
        wait(remaining / 1000000, (int)(remaining % 1000000));
        remaining -= System.nanoTime() - before;
      }
      return true;
    }

    public <T> HttpResponse<T> send(HttpRequest request, HttpResponse.BodyHandler<T> responseBodyHandler)
      throws IOException, InterruptedException {
      Objects.requireNonNull(request);
      Objects.requireNonNull(responseBodyHandler);
      return DoppioHttpExchange.await(sendAsync(request, responseBodyHandler));
    }

    public <T> CompletableFuture<HttpResponse<T>> sendAsync(
      HttpRequest request,
      HttpResponse.BodyHandler<T> responseBodyHandler) {
      Objects.requireNonNull(request);
      Objects.requireNonNull(responseBodyHandler);
      synchronized (this) {
        if (stopping) return failedFuture(new IOException("closed"));
        // Fetch has no local bind operation. Never send with a different
        // source address from the one explicitly requested.
        if (localAddress != null) return failedFuture(
            new UnsupportedOperationException("HTTP transport cannot bind a local address"));
        CompletableFuture<HttpResponse<T>> result = DoppioHttpExchange.start(this, request, responseBodyHandler);
        pending.add(result);
        result.whenComplete((value, failure) -> finished(result));
        return result;
      }
    }

    public <T> CompletableFuture<HttpResponse<T>> sendAsync(
      HttpRequest request,
      HttpResponse.BodyHandler<T> responseBodyHandler,
      HttpResponse.PushPromiseHandler<T> pushPromiseHandler) {
      Objects.requireNonNull(pushPromiseHandler);
      return sendAsync(request, responseBodyHandler);
    }
  }

  private static final class NoProxySelector extends ProxySelector {
    private static final NoProxySelector INSTANCE = new NoProxySelector();

    public List<java.net.Proxy> select(URI uri) {
      Objects.requireNonNull(uri);
      return Collections.singletonList(java.net.Proxy.NO_PROXY);
    }

    public void connectFailed(URI uri, SocketAddress sa, IOException ioe) {
      Objects.requireNonNull(uri);
      Objects.requireNonNull(sa);
      Objects.requireNonNull(ioe);
    }
  }

  private static final class WebSocketBuilder implements WebSocket.Builder {
    private final HttpClient client;
    private Duration timeout;
    private String[] protocols = new String[0];
    private boolean headers;

    WebSocketBuilder(HttpClient client) { this.client = client; }

    public WebSocket.Builder header(String name, String value) {
      Objects.requireNonNull(name);
      Objects.requireNonNull(value);
      headers = true;
      return this;
    }

    public WebSocket.Builder connectTimeout(Duration timeout) {
      Objects.requireNonNull(timeout);
      if (timeout.isZero() || timeout.isNegative()) throw new IllegalArgumentException();
      this.timeout = timeout;
      return this;
    }

    public WebSocket.Builder subprotocols(String mostPreferred, String... lesserPreferred) {
      Objects.requireNonNull(mostPreferred);
      Objects.requireNonNull(lesserPreferred);
      String[] next = new String[lesserPreferred.length + 1];
      next[0] = mostPreferred;
      for (int i = 0; i < lesserPreferred.length; i++) next[i + 1] = Objects.requireNonNull(lesserPreferred[i]);
      protocols = next;
      return this;
    }

    public CompletableFuture<WebSocket> buildAsync(URI uri, WebSocket.Listener listener) {
      Objects.requireNonNull(uri);
      Objects.requireNonNull(listener);
      if (!("ws".equalsIgnoreCase(uri.getScheme()) || "wss".equalsIgnoreCase(uri.getScheme())) ||
          uri.getHost() == null || uri.getRawFragment() != null || uri.getRawUserInfo() != null) {
        return failedFuture(new IllegalArgumentException("Invalid WebSocket URI"));
      }
      Set<String> unique = new HashSet<>();
      for (String protocol : protocols) {
        if (!protocol.matches("[a-zA-Z0-9!#$%&'*+.^_`|~-]+") || !unique.add(protocol)) {
          return failedFuture(new IllegalArgumentException("Invalid WebSocket subprotocol"));
        }
      }
      if (headers || !(client instanceof BuiltHttpClient) || client.authenticator().isPresent() ||
          client.cookieHandler().isPresent() || client.proxy().isPresent() ||
          ((BuiltHttpClient)client).localAddress != null) {
        return failedFuture(new UnsupportedOperationException("Unsupported WebSocket client options"));
      }
      BuiltHttpClient owner = (BuiltHttpClient)client;
      Duration limit = timeout == null ? client.connectTimeout().orElse(null) : timeout;
      int millis = limit == null ? 0 : limit.getSeconds() > Integer.MAX_VALUE / 1000 ?
        Integer.MAX_VALUE : (int)Math.min(Integer.MAX_VALUE,Math.max(1,limit.toMillis()));
      synchronized (owner) {
        if (owner.stopping) return failedFuture(new IOException("closed"));
        CompletableFuture<WebSocket> result = DoppioWebSocket.start(uri.toASCIIString(),listener,
            String.join(",",protocols),millis);
        owner.pending.add(result);
        result.whenComplete((socket,error) -> owner.finished(result));
        return result;
      }
    }
  }

  private static <T> CompletableFuture<T> failedFuture(Throwable failure) {
    CompletableFuture<T> future = new CompletableFuture<T>();
    future.completeExceptionally(failure);
    return future;
  }

  private static SSLParameters copySSLParameters(SSLParameters input) {
    SSLParameters copy = new SSLParameters(input.getCipherSuites(), input.getProtocols());
    copy.setAlgorithmConstraints(input.getAlgorithmConstraints());
    copy.setEndpointIdentificationAlgorithm(input.getEndpointIdentificationAlgorithm());
    copy.setServerNames(input.getServerNames());
    copy.setSNIMatchers(input.getSNIMatchers());
    copy.setUseCipherSuitesOrder(input.getUseCipherSuitesOrder());
    copy.setEnableRetransmissions(input.getEnableRetransmissions());
    copy.setMaximumPacketSize(input.getMaximumPacketSize());
    if (input.getNeedClientAuth()) {
      copy.setNeedClientAuth(true);
    } else if (input.getWantClientAuth()) {
      copy.setWantClientAuth(true);
    }
    return copy;
  }
}
