package javax.naming.ldap.spi;

import java.util.Map;
import java.util.Optional;
import javax.naming.NamingException;

public abstract class LdapDnsProvider {
    protected LdapDnsProvider() {
        SecurityManager manager = System.getSecurityManager();
        if (manager != null) manager.checkPermission(new RuntimePermission("ldapDnsProvider"));
    }

    public abstract Optional<LdapDnsProviderResult> lookupEndpoints(String url, Map<?, ?> env)
        throws NamingException;
}
