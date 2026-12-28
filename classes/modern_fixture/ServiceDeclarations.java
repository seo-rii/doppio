package classes.modern_test;

import java.security.*;
import java.util.concurrent.CompletionException;
import javax.security.auth.Subject;
import javax.management.remote.rmi.RMIConnectorServer;
import java.io.ObjectInputFilter;
import java.rmi.Remote;
import java.rmi.server.UnicastRemoteObject;

@SuppressWarnings({"deprecation","removal"})
public class ServiceDeclarations {
  public static final class Config implements SecureRandomParameters {}
  public static final class TestProvider extends Provider {
    TestProvider() {
      super("Probe","3.14.15-beta","Test");
      put("SecureRandom.Probe",ProbeSpi.class.getName());
    }
  }
  public static final class ProbeSpi extends SecureRandomSpi {
    final SecureRandomParameters config;
    public ProbeSpi(SecureRandomParameters config) { super(config); this.config = config; }
    protected SecureRandomParameters engineGetParameters() { return config; }
    protected void engineSetSeed(byte[] seed) { throw new AssertionError(); }
    protected byte[] engineGenerateSeed(int n) { throw new AssertionError(); }
    protected void engineNextBytes(byte[] bytes) { throw new AssertionError(); }
    protected void engineNextBytes(byte[] bytes, SecureRandomParameters params) {
      System.out.println("next|" + (params == config) + "|" + bytes.length);
    }
    protected void engineReseed(SecureRandomParameters params) {
      System.out.println("reseed|" + (params == config) + "|" + (params == null));
    }
  }
  public static void main(String[] args) throws Exception {
    Subject subject = new Subject();
    System.out.println(Subject.current() == null);
    System.out.println(Subject.callAs(subject, () -> {
      boolean first = Subject.current() == subject;
      boolean second = Subject.callAs(null, () -> Subject.current() == null);
      return first + "|" + second + "|" + (Subject.current() == subject);
    }));
    try { Subject.callAs(subject,() -> {throw new Exception("checked");}); }
    catch (CompletionException ex) { System.out.println(ex.getCause().getMessage() + "|" + (Subject.current() == null)); }
    Permissions permissions = new Permissions();
    permissions.add(new RuntimePermission("example"));
    System.out.println(permissions.elementsAsStream().findFirst().get().getName());
    System.out.println(new ProtectionDomain(null,null).staticPermissionsOnly() + "|" +
        new ProtectionDomain(null,null,null,null).staticPermissionsOnly());
    TestProvider p = new TestProvider();
    System.out.println(p.getVersionStr() + "|" + p.getVersion() + "|" + p.get("Provider.id version") + "|" + p.isConfigured());
    try { p.configure("x"); throw new AssertionError(); }
    catch (UnsupportedOperationException ok) { System.out.println("configure"); }
    Config c = new Config();
    SecureRandom random = SecureRandom.getInstance("Probe",c,p);
    System.out.println(random.getAlgorithm() + "|" + (c == random.getParameters()) + "|" + (p == random.getProvider()));
    random.nextBytes(new byte[2],c);
    random.reseed();
    random.reseed(c);
    try { random.reseed(null); throw new AssertionError(); }
    catch (IllegalArgumentException ok) { System.out.println("null"); }
    System.out.println(UnicastRemoteObject.class.getMethod("exportObject",Remote.class,int.class,
        ObjectInputFilter.class).getReturnType().getName());
    System.out.println(RMIConnectorServer.class.getField("SERIAL_FILTER_PATTERN").getType().getName());
  }
}
