package javax.naming.ldap.spi;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;

public final class LdapDnsProviderResult {
    private final String domainName;
    private final List<String> endpoints;

    public LdapDnsProviderResult(String domainName, List<String> endpoints) {
        this.domainName = domainName == null ? "" : domainName;
        List<String> copy = new ArrayList<>(endpoints);
        for (String entry : copy) Objects.requireNonNull(entry);
        this.endpoints = Collections.unmodifiableList(copy);
    }

    public String getDomainName() { return domainName; }
    public List<String> getEndpoints() { return endpoints; }
}
