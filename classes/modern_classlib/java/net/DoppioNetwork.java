package java.net;

import java.io.IOException;
import java.nio.charset.Charset;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Stream;

/** Operations shared by the SDK's network classes. No hostname or proxy lookup. */
final class DoppioNetwork {
  private static final ConcurrentHashMap<String,Boolean> caches = new ConcurrentHashMap<>();

  static PasswordAuthentication requestPasswordAuthentication(Authenticator selected, String name,
      InetAddress site, int port, String protocol, String prompt, String scheme, URL url,
      Authenticator.RequestorType type) {
    Authenticator target = selected == null ? Authenticator.getDefault() : selected;
    if (target == null) return null;
    return target.requestPasswordAuthenticationInstance(name, site, port, protocol, prompt, scheme, url, type);
  }

  static Stream<NetworkInterface> networkInterfaces() throws SocketException {
    return Collections.list(NetworkInterface.getNetworkInterfaces()).stream();
  }

  static Stream<NetworkInterface> subInterfaces(NetworkInterface device) {
    return Collections.list(device.getSubInterfaces()).stream();
  }

  static Stream<InetAddress> inetAddresses(NetworkInterface device) {
    return Collections.list(device.getInetAddresses()).stream();
  }

  static ProxySelector of(InetSocketAddress address) {
    List<Proxy> direct = Collections.singletonList(Proxy.NO_PROXY);
    List<Proxy> target = address == null ? direct : Collections.singletonList(new Proxy(Proxy.Type.HTTP, address));
    boolean legacy = "21".equals(System.getProperty("doppio.java.release"));
    return new ProxySelector() {
      public List<Proxy> select(URI uri) {
        if (uri == null || uri.getScheme() == null) {
          if (legacy) throw new NullPointerException();
          throw new IllegalArgumentException("URI with protocol required");
        }
        String s = uri.getScheme();
        return "http".equalsIgnoreCase(s) || "https".equalsIgnoreCase(s) ? target : direct;
      }
      public void connectFailed(URI uri, SocketAddress endpoint, IOException error) {
        if (!legacy && (uri == null || endpoint == null || error == null)) {
          throw new IllegalArgumentException("Null argument");
        }
      }
    };
  }

  static URL of(URI uri, URLStreamHandler handler) throws MalformedURLException {
    if (!uri.isAbsolute()) throw new IllegalArgumentException("URI is not absolute");
    String scheme = uri.getScheme();
    if ("url".equalsIgnoreCase(scheme)) {
      try {
        URI nested = new URI(uri.toString().substring(4));
        if (nested.isAbsolute()) scheme = nested.getScheme();
      } catch (URISyntaxException invalid) {
        throw new MalformedURLException(invalid.getMessage());
      }
    }
    if (handler != null && ("file".equalsIgnoreCase(scheme) || "jrt".equalsIgnoreCase(scheme))) {
      throw new IllegalArgumentException("Cannot override URLStreamHandler for protocol " + scheme);
    }
    return new URL(null, uri.toString(), handler);
  }

  static void setAuthenticator(HttpURLConnection connection, Authenticator auth) {
    throw new UnsupportedOperationException("Supplying an authenticator is not supported by " + connection.getClass());
  }

  static void setDefaultUseCaches(String protocol, boolean value) {
    caches.put(protocol.toLowerCase(Locale.ROOT), value);
  }

  static boolean cache(String protocol, boolean fallback) {
    return caches.getOrDefault(protocol.toLowerCase(Locale.ROOT), fallback);
  }

  static boolean initialCache(URL url, boolean fallback) {
    return url == null ? fallback : cache(url.getProtocol(), fallback);
  }

  private static final String HEX = "0123456789ABCDEF";

  private static boolean unchanged(char c) {
    return c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || " .-*_".indexOf(c) >= 0;
  }

  // Convert a run as a unit. Stateful encodings, UTF-16 BOMs and surrogate
  // pairs cannot be handled by encoding the characters one at a time.
  static String encode(String input, Charset charset) {
    Objects.requireNonNull(charset);
    StringBuilder out = new StringBuilder(input.length());
    boolean changed = false;
    for (int i = 0; i < input.length();) {
      char c = input.charAt(i);
      if (unchanged(c)) {
        if (c == ' ') changed = true;
        out.append(c == ' ' ? '+' : c);
        i++;
      } else {
        changed = true;
        int begin = i++;
        while (i < input.length() && !unchanged(input.charAt(i))) i++;
        for (byte b : input.substring(begin,i).getBytes(charset)) {
          out.append('%').append(HEX.charAt((b & 255) >>> 4)).append(HEX.charAt(b & 15));
        }
      }
    }
    return changed ? out.toString() : input;
  }

  static String decode(String input, Charset charset) {
    Objects.requireNonNull(charset);
    boolean legacy = "21".equals(System.getProperty("doppio.java.release"));
    byte[] bytes = null;
    StringBuilder out = new StringBuilder(input.length());
    boolean changed = false;
    for (int i = 0; i < input.length();) {
      char c = input.charAt(i);
      if (c == '%') {
        if (bytes == null) bytes = new byte[(input.length() - i) / 3];
        int size = 0;
        do {
          if (i + 2 >= input.length()) throw new IllegalArgumentException("Incomplete trailing escape pattern");
          // Java 21 used signed radix parsing, including Unicode digits.
          // Current form escapes require exactly two ASCII hex digits.
          char a = input.charAt(i+1), b = input.charAt(i+2);
          int hi = Character.digit(a,16), lo = Character.digit(b,16);
          if (legacy && (a == '+' || (a == '-' && lo == 0))) hi = 0;
          if (hi < 0 || lo < 0 || (!legacy && (a > 127 || b > 127))) {
            throw new IllegalArgumentException("Illegal form escape");
          }
          bytes[size++] = (byte)((hi << 4) | lo);
          i += 3;
        } while (i < input.length() && input.charAt(i) == '%');
        changed = true;
        out.append(new String(bytes,0,size,charset));
      } else {
        if (c == '+') changed = true;
        out.append(c == '+' ? ' ' : c);
        i++;
      }
    }
    return changed ? out.toString() : input;
  }
}
