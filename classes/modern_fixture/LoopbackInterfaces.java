package classes.modern_test;

import java.net.*;
import java.util.*;

public final class LoopbackInterfaces {
  private static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
  }

  public static void main(String[] args) throws Exception {
    InetAddress v4 = InetAddress.getByName("127.0.0.1");
    InetAddress v6 = InetAddress.getByName("::1");
    check(v4 instanceof Inet4Address && v6 instanceof Inet6Address,"family");
    check(v4.isLoopbackAddress() && v6.isLoopbackAddress(),"loopback");
    check(v6.equals(InetAddress.getByName("[::1]")) && v6.equals(InetAddress.getByAddress(v6.getAddress())),"IPv6 literal");
    System.out.println("loopback=" + v4.getHostAddress() + "/" + v6.getHostAddress());
    NetworkInterface device = NetworkInterface.getByInetAddress(v6);
    check(device != null && device.equals(NetworkInterface.getByInetAddress(v4)),"address lookup");
    check(device.getIndex() > 0 && device.equals(NetworkInterface.getByIndex(device.getIndex())),"index lookup");
    check(device.getName().equals("lo") && device.equals(NetworkInterface.getByName("lo")),"name lookup");
    check(device.isUp() && device.isLoopback() && !device.isPointToPoint() && device.getMTU()>0,"flags");
    check(device.getHardwareAddress() == null && device.getParent() == null,"loopback metadata");
    check(NetworkInterface.getByName("doppio-no-such-nic") == null,"unknown name");
    check(NetworkInterface.getByInetAddress(InetAddress.getByName("::2")) == null,"unknown address");
    System.out.println("interface=by-address,by-name,by-index,up,loopback");
    List<InetAddress> values = Collections.list(device.getInetAddresses());
    check(values.contains(v4) && values.contains(v6),"addresses");
    check(NetworkInterface.networkInterfaces().anyMatch(device::equals),"enumeration");
    check(device.getInterfaceAddresses().stream().anyMatch(a -> a.getAddress().equals(v6) &&
        a.getNetworkPrefixLength() == 128 && a.getBroadcast() == null),"IPv6 binding");
    check(device.getInterfaceAddresses().stream().anyMatch(a -> a.getAddress().equals(v4) &&
        a.getNetworkPrefixLength() == 8 && a.getBroadcast() == null),"IPv4 binding");
    System.out.println("bindings=ipv4/8,ipv6/128");
  }
}
