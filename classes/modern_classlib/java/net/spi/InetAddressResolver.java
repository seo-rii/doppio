package java.net.spi;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.stream.Stream;

public interface InetAddressResolver {
    Stream<InetAddress> lookupByName(String host, LookupPolicy policy) throws UnknownHostException;
    String lookupByAddress(byte[] addr) throws UnknownHostException;

    final class LookupPolicy {
        public static final int IPV4 = 1;
        public static final int IPV6 = 2;
        public static final int IPV4_FIRST = 4;
        public static final int IPV6_FIRST = 8;
        private final int characteristics;

        private LookupPolicy(int flags) {
            this.characteristics = flags;
        }

        public static LookupPolicy of(int flags) {
            if ((flags & (IPV4 | IPV6)) == 0 ||
                    (flags & (IPV4_FIRST | IPV6_FIRST)) == (IPV4_FIRST | IPV6_FIRST) ||
                    ((flags & IPV4_FIRST) != 0 && (flags & IPV4) == 0) ||
                    ((flags & IPV6_FIRST) != 0 && (flags & IPV6) == 0)) {
                throw new IllegalArgumentException("Invalid address lookup policy " + flags);
            }
            return new LookupPolicy(flags);
        }

        public int characteristics() { return characteristics; }
    }
}
