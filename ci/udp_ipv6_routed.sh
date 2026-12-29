#!/usr/bin/env bash
# Use a disposable loopback network. The parent network and routes never change.
set -eu
exec unshare --user --map-root-user --net bash -eu -c '
  ip link set dev lo up multicast on
  ip -6 route add ff11::173:42/128 dev lo
  ip -6 route get ff11::173:42 oif lo
  exec node ci/udp_loopback.mjs --multicast6 --require-route
'
