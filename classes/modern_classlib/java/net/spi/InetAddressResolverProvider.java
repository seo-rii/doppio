package java.net.spi;

public abstract class InetAddressResolverProvider {
    protected InetAddressResolverProvider() {
        SecurityManager manager = System.getSecurityManager();
        if (manager != null) manager.checkPermission(new RuntimePermission("inetAddressResolverProvider"));
    }

    public abstract InetAddressResolver get(Configuration configuration);
    public abstract String name();

    public interface Configuration {
        InetAddressResolver builtinResolver();
        String lookupLocalHostName();
    }
}
