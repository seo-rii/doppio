import type * as JVMTypes from '../includes/JVMTypes';

/** Only the two exact loopback literals are eligible for a host grant.
 * Preserve the address family. In particular an IPv4-mapped Inet6Address
 * is not the IPv6 loopback, even if the mapped address is 127.0.0.1. */
export function loopbackHost(address: JVMTypes.java_net_InetAddress): string {
  const holder = address && address['java/net/InetAddress/holder'];
  if (!holder) return null;
  const family = holder['java/net/InetAddress$InetAddressHolder/family'];
  if (family === 1) return holder['java/net/InetAddress$InetAddressHolder/address'] === 0x7f000001 ? '127.0.0.1' : null;
  if (family !== 2) return null;
  const v6 = (address as JVMTypes.java_net_Inet6Address)['java/net/Inet6Address/holder6'];
  if (!v6) return null;
  const ip = v6['java/net/Inet6Address$Inet6AddressHolder/ipaddress'];
  const scope = v6['java/net/Inet6Address$Inet6AddressHolder/scope_id'];
  if (!ip || ip.array.length !== 16 || ip.array[15] !== 1 || (scope !== 0 && scope !== 1)) return null;
  for (let i = 0; i < 15; i++) if (ip.array[i] !== 0) return null;
  return '::1';
}

export type LoopbackGrant = {host: '127.0.0.1' | '::1'; port: number};

/** Parse startup configuration without DNS, wildcard hosts or implicit
 * defaults. An OS-assigned port is available only to listener grants. */
export function parseLoopbackGrant(value: string, ephemeral = false): LoopbackGrant {
  const match = /^(127\.0\.0\.1|\[::1\]):(0|[1-9][0-9]{0,4})$/.exec(value);
  if (!match || +match[2] > 65535 || (!ephemeral && !+match[2])) return null;
  return {host: match[1] === '[::1]' ? '::1' : '127.0.0.1', port:+match[2]};
}
