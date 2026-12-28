package classes.modern_test;

import java.net.http.HttpClient;
import java.util.Arrays;
import javax.net.ssl.*;
import javax.net.ssl.SSLEngineResult.HandshakeStatus;
import javax.net.ssl.SSLEngineResult.Status;

public final class TlsValues {
  static void check(boolean ok) { if (!ok) throw new AssertionError(); }
  static void invalid(Runnable action) {
    try { action.run(); throw new AssertionError("accepted invalid parameter"); }
    catch (IllegalArgumentException expected) {}
  }
  public static void main(String[] args) throws Exception {
    SSLParameters params = new SSLParameters();
    for (SSLParameters p : new SSLParameters[]{params, new SSLParameters(new String[]{"test"}),
        new SSLParameters(new String[0],new String[0])}) {
      check(p.getEnableRetransmissions() && p.getMaximumPacketSize() == 0);
      check(p.getApplicationProtocols().length == 0);
      check(p.getNamedGroups() == null && p.getSignatureSchemes() == null);
    }
    params.setEnableRetransmissions(false);
    params.setMaximumPacketSize(1430);
    invalid(() -> params.setMaximumPacketSize(-1));
    check(!params.getEnableRetransmissions() && params.getMaximumPacketSize() == 1430);
    System.out.println("packet=" + params.getMaximumPacketSize() + "/" + params.getEnableRetransmissions());

    String[] list = {"one","two"};
    params.setNamedGroups(list);
    params.setSignatureSchemes(list);
    params.setApplicationProtocols(list);
    list[0] = "changed";
    params.getNamedGroups()[1] = null;
    params.getSignatureSchemes()[1] = null;
    params.getApplicationProtocols()[1] = null;
    invalid(() -> params.setApplicationProtocols(null));
    invalid(() -> params.setApplicationProtocols(new String[]{""}));
    invalid(() -> params.setApplicationProtocols(new String[]{null}));
    invalid(() -> params.setSignatureSchemes(new String[]{"  "}));
    invalid(() -> params.setSignatureSchemes(new String[]{null}));
    invalid(() -> params.setNamedGroups(new String[]{"a","a"}));
    invalid(() -> params.setNamedGroups(new String[]{"\u2003"}));
    invalid(() -> params.setNamedGroups(new String[]{null}));
    System.out.println("arrays=" + Arrays.toString(params.getApplicationProtocols()) + "/" +
      Arrays.toString(params.getSignatureSchemes()) + "/" + Arrays.toString(params.getNamedGroups()));
    params.setApplicationProtocols(new String[]{"h2","h2"," "});
    params.setNamedGroups(new String[]{"a","A"});
    params.setSignatureSchemes(new String[]{"b","b"});
    try (HttpClient client = HttpClient.newBuilder().sslParameters(params).build()) {
      params.setMaximumPacketSize(19);
      SSLParameters copy = client.sslParameters();
      System.out.println("http=" + copy.getMaximumPacketSize() + "/" + copy.getEnableRetransmissions() + "/" +
        Arrays.toString(copy.getApplicationProtocols()) + "/" + Arrays.toString(copy.getNamedGroups()) + "/" +
        Arrays.toString(copy.getSignatureSchemes()));
      copy.setMaximumPacketSize(32);
      check(client.sslParameters().getMaximumPacketSize() == 1430);
    }
    params.setSignatureSchemes(null);
    params.setNamedGroups(null);
    check(params.getSignatureSchemes() == null && params.getNamedGroups() == null);
    params.setSignatureSchemes(new String[0]);
    params.setNamedGroups(new String[0]);
    check(params.getSignatureSchemes().length == 0 && params.getNamedGroups().length == 0);

    HandshakeStatus hs = HandshakeStatus.NEED_UNWRAP_AGAIN;
    check(HandshakeStatus.valueOf("NEED_UNWRAP_AGAIN") == hs && hs.ordinal() == 5);
    System.out.println("handshake=" + Arrays.toString(HandshakeStatus.values()));
    SSLEngineResult basic = new SSLEngineResult(Status.OK,hs,0,0);
    check(basic.sequenceNumber() == -1);
    for (long value : new long[]{-1,-2,0,1,Long.MAX_VALUE,Long.MIN_VALUE}) {
      SSLEngineResult r = new SSLEngineResult(Status.OK,hs,4,9,value);
      check(r.getStatus() == Status.OK && r.getHandshakeStatus() == hs && r.sequenceNumber() == value);
      check(r.bytesConsumed() == 4 && r.bytesProduced() == 9);
      System.out.println(r.toString().replace('\n','/'));
    }
    invalid(() -> new SSLEngineResult(null,hs,0,0,0));
    invalid(() -> new SSLEngineResult(Status.OK,null,0,0,0));
    invalid(() -> new SSLEngineResult(Status.OK,hs,-1,0,0));
    invalid(() -> new SSLEngineResult(Status.OK,hs,0,-1,0));

    Throwable cause = new Exception("cause");
    for (SSLException error : new SSLException[]{new SSLHandshakeException("a",cause), new SSLKeyException("b",cause),
        new SSLPeerUnverifiedException("c",cause), new SSLProtocolException("d",cause)}) {
      check(error.getCause() == cause);
      System.out.println(error.getClass().getSimpleName() + "=" + error.getMessage());
    }
  }
}
