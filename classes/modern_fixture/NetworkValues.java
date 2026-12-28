package classes.modern_test;

import java.io.IOException;
import java.net.*;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.*;

public final class NetworkValues {
  interface Task { void run() throws Exception; }
  static void check(boolean ok) { if (!ok) throw new AssertionError(); }
  static void error(Class<?> type, Task task) throws Exception {
    try { task.run(); throw new AssertionError("missing " + type); }
    catch (Exception ex) { if (ex.getClass() != type) throw ex; }
  }

  static String outcome(Task task) throws Exception {
    try { task.run(); return "accepted"; }
    catch (IllegalArgumentException | NullPointerException ex) { return ex.getClass().getSimpleName(); }
  }

  static final class LocalAuth extends Authenticator {
    int count;
    protected PasswordAuthentication getPasswordAuthentication() {
      count++;
      check(Thread.holdsLock(this));
      return new PasswordAuthentication(getRequestingHost() + "/" + getRequestingSite().getHostAddress() + ":" +
        getRequestingPort() + "/" + getRequestingProtocol() + "/" + getRequestingPrompt() + "/" +
        getRequestingScheme() + "/" + getRequestingURL().getPath() + "/" + getRequestorType(), new char[]{'x'});
    }
  }

  static final class LocalHTTP extends HttpURLConnection {
    LocalHTTP(URL u) { super(u); }
    public void connect() { connected = true; }
    public void disconnect() { connected = false; }
    public boolean usingProxy() { return false; }
  }

  public static void main(String[] args) throws Exception {
    URL url = URL.of(URI.create("http://example.invalid:80/p%20q?x#y"), null);
    InetAddress local = InetAddress.getByAddress(new byte[]{127,0,0,1});
    Authenticator original = Authenticator.getDefault();
    LocalAuth a = new LocalAuth(), b = new LocalAuth();
    try {
      Authenticator.setDefault(a);
      check(Authenticator.getDefault() == a);
      PasswordAuthentication value = Authenticator.requestPasswordAuthentication(null, "name", local, 80,
        "http","one","Basic",url,Authenticator.RequestorType.SERVER);
      System.out.println("default=" + value.getUserName());
      value = Authenticator.requestPasswordAuthentication(b, "proxy", local, 999,
        "https","two","Other",url,Authenticator.RequestorType.PROXY);
      System.out.println("explicit=" + value.getUserName());
      value = b.requestPasswordAuthenticationInstance("name",local,80,"http","three","Basic",url,Authenticator.RequestorType.SERVER);
      check(value.getUserName().contains("/three/") && a.count == 1 && b.count == 2);
      Authenticator.setDefault(null);
      check(Authenticator.requestPasswordAuthentication(null, "h", local, 1, "p","q","s",url,null) == null);
    } finally { Authenticator.setDefault(original); }

    ProxySelector selector = ProxySelector.of(InetSocketAddress.createUnresolved("proxy.invalid",3128));
    URI target = URI.create("hTtPs://example.invalid/");
    List<Proxy> proxies = selector.select(target);
    check(proxies.size() == 1 && proxies.get(0).type() == Proxy.Type.HTTP);
    check(((InetSocketAddress)proxies.get(0).address()).getPort() == 3128);
    check(selector.select(URI.create("ftp://example.invalid/")).get(0) == Proxy.NO_PROXY);
    check(ProxySelector.of(null).select(target).get(0) == Proxy.NO_PROXY);
    selector.connectFailed(target,proxies.get(0).address(),new IOException());
    error(UnsupportedOperationException.class, () -> proxies.add(Proxy.NO_PROXY));
    System.out.println("invalid-proxy=" + outcome(() -> selector.select(null)) + "/" +
      outcome(() -> selector.select(URI.create("path"))) + "/" +
      outcome(() -> selector.connectFailed(target,null,new IOException())));
    System.out.println("proxy=http,https,direct,immutable");

    URLStreamHandler handler = new URLStreamHandler() {
      protected URLConnection openConnection(URL u) { return new LocalHTTP(u); }
    };
    check(url.getRef().equals("y") && url.getQuery().equals("x"));
    URI custom = URI.create("local://example.invalid/s");
    error(IllegalArgumentException.class, () -> URL.of(URI.create("abc"),handler));
    error(IllegalArgumentException.class, () -> URL.of(URI.create("file:/p"),handler));
    error(IllegalArgumentException.class, () -> URL.of(URI.create("jrt:/p"),handler));
    error(MalformedURLException.class, () -> URL.of(custom,null));
    URL u = URL.of(custom,handler);
    LocalHTTP before = (LocalHTTP)u.openConnection();
    boolean old = before.getDefaultUseCaches();
    check(URLConnection.getDefaultUseCaches("LOCAL") == old);
    HttpURLConnection.setDefaultUseCaches("LoCal",!old);
    check(JarURLConnection.getDefaultUseCaches("local") != old);
    LocalHTTP after = (LocalHTTP)u.openConnection();
    check(after.getUseCaches() != old && before.getUseCaches() == old);
    URLConnection.setDefaultUseCaches("LOCAL",old);
    check(after.getUseCaches() != old && u.openConnection().getUseCaches() == old);
    error(UnsupportedOperationException.class, () -> after.setAuthenticator(a));
    error(NullPointerException.class, () -> URLConnection.getDefaultUseCaches(null));
    System.out.println("url=" + u + ",per-protocol-cache,custom-handler");

    for (Charset cs : new Charset[]{StandardCharsets.UTF_8,StandardCharsets.UTF_16,StandardCharsets.ISO_8859_1}) {
      String input = "a b+c.%~-_*éÅ/가🐈";
      String encoded = URLEncoder.encode(input,cs);
      String decoded = URLDecoder.decode(encoded,cs);
      System.out.println(cs.name() + "=" + encoded + "/" + decoded.length());
    }
    error(IllegalArgumentException.class, () -> URLDecoder.decode("%",StandardCharsets.UTF_8));
    error(IllegalArgumentException.class, () -> URLDecoder.decode("%0Q",StandardCharsets.UTF_8));
    error(NullPointerException.class, () -> URLEncoder.encode("a",(Charset)null));
    check(URLDecoder.decode("%fF",StandardCharsets.UTF_8).equals("\uFFFD"));

    for (String escaped : new String[]{"%+1","%-0","%１２"}) {
      try {
        String decoded = URLDecoder.decode(escaped,StandardCharsets.ISO_8859_1);
        System.out.println("escape=" + escaped + "/" + (int)decoded.charAt(0));
      } catch (IllegalArgumentException invalid) {
        System.out.println("escape=" + escaped + "/invalid");
      }
    }

    List<NetworkInterface> all = NetworkInterface.networkInterfaces().toList();
    check(!all.isEmpty() && all.size() == Collections.list(NetworkInterface.getNetworkInterfaces()).size());
    for (NetworkInterface device : all) {
      check(device.inetAddresses().toList().equals(Collections.list(device.getInetAddresses())));
      check(device.subInterfaces().toList().equals(Collections.list(device.getSubInterfaces())));
    }
    System.out.println("interfaces=matches-enumerations");
  }
}
