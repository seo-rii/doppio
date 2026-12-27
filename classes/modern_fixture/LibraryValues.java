package classes.modern_test;

import java.io.*;
import java.net.spi.InetAddressResolver.LookupPolicy;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.spi.AbstractResourceBundleProvider;
import java.util.spi.ToolProvider;
import java.util.zip.CRC32C;
import java.util.zip.Checksum;
import javax.management.ConstructorParameters;
import javax.naming.ldap.spi.LdapDnsProviderResult;

public final class LibraryValues {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    @ConstructorParameters({"name"})
    public LibraryValues(String name) {}

    static class Bundles extends AbstractResourceBundleProvider {
        Bundles(String... formats) {
            super(formats);
        }
        String name(String base, Locale locale) {
            return toBundleName(base, locale);
        }
    }

    static class Echo implements ToolProvider {
        public String name() { return "echo"; }
        public int run(PrintWriter out, PrintWriter err, String... args) {
            out.print(args[0]);
            err.print(args[1]);
            return 42;
        }
    }

    public static void main(String[] args) throws Exception {
        Checksum sum = new CRC32C();
        byte[] bytes = "123456789".getBytes(StandardCharsets.US_ASCII);
        sum.update(bytes);
        check(sum.getValue() == 0xe3069283L);
        for (ByteBuffer buf : new ByteBuffer[]{ByteBuffer.allocateDirect(12), ByteBuffer.allocate(12)}) {
            sum.reset();
            sum.update(0x131);
            sum.update(bytes, 1, 2);
            buf.position(1).put(bytes, 3, 6).flip().position(1);
            ByteBuffer view = buf.asReadOnlyBuffer();
            sum.update(view);
            check(sum.getValue() == 0xe3069283L && view.position() == view.limit());
            check(buf.position() == 1);
        }
        try { sum.update(bytes, 1, Integer.MAX_VALUE); throw new AssertionError(); }
        catch (ArrayIndexOutOfBoundsException expected) {}
        check(sum.getValue() == 0xe3069283L);
        System.out.println("CRC32C|vector=e3069283|direct=true|readonly=true|bounds=true");

        int accepted = 0;
        for (int flags = 0; flags < 32; flags++) {
            try {
                check(LookupPolicy.of(flags).characteristics() == flags);
                accepted |= 1 << flags;
            } catch (IllegalArgumentException expected) {}
        }
        List<String> urls = new ArrayList<>(Arrays.asList("one", "two"));
        LdapDnsProviderResult result = new LdapDnsProviderResult(null, urls);
        urls.clear();
        check(result.getDomainName().isEmpty() && result.getEndpoints().size() == 2);
        try { result.getEndpoints().clear(); throw new AssertionError(); }
        catch (UnsupportedOperationException expected) {}
        check(LibraryValues.class.getConstructor(String.class)
            .getAnnotation(ConstructorParameters.class).value()[0].equals("name"));
        System.out.println("POLICY|mask=" + accepted + "|endpoints=copy|annotation=true");

        Bundles bundles = new Bundles("java.class", "java.properties");
        check(bundles.name("other", Locale.US).equals("other_en_US"));
        check(bundles.getBundle("not.present.DoppioProbe", Locale.ROOT) == null);
        try { new Bundles("unknown"); throw new AssertionError(); }
        catch (IllegalArgumentException expected) {}
        ByteArrayOutputStream out = new ByteArrayOutputStream(), err = new ByteArrayOutputStream();
        ToolProvider tool = new Echo();
        check(tool.run(new PrintStream(out), new PrintStream(err), "abc", "def") == 42);
        check(out.toString().equals("abc") && err.toString().equals("def"));
        check(tool.description().isEmpty());
        check(ToolProvider.findFirst("no-such-doppio-test-provider").isEmpty());
        System.out.println("PROVIDERS|bundleName=true|missing=true|forwarding=true|flush=true");
    }
}
