#!/bin/sh
# Raises the packet size (MTU) of WSL's network link to 1500 when WSL set it
# lower. On a real PC WSL set it to 1280, probably because of a VPN adapter on
# Windows. Tailscale wraps each packet with about 80 more bytes, so the large
# packets of a TLS handshake no longer fit: the Funnel address answered small
# packets but every https request stalled before the certificate arrived.
#
# WSL sets the link again whenever WSL itself restarts, so start.sh runs this
# each time. All WSL 2 distros on a PC share this one link, so the change
# reaches them too, until WSL restarts.
#
# LUMINA_MTU in /etc/lumina/runner.env picks another size; LUMINA_MTU=off
# leaves the link as WSL set it.
want=${LUMINA_MTU:-1500}
dev=${LUMINA_NET_DEV:-eth0}
sys=${LUMINA_SYS_NET:-/sys/class/net}   # tests point this at a fake folder
[ "$want" = off ] && exit 0
case $want in ''|*[!0-9]*) echo "LUMINA_MTU must be a number or off, not '$want'"; exit 0 ;; esac
[ -r "$sys/$dev/mtu" ] || exit 0
have=$(cat "$sys/$dev/mtu")
[ "$have" -lt "$want" ] || exit 0
if ip link set dev "$dev" mtu "$want" 2>/dev/null; then
  echo "raised the $dev packet size from $have to $want"
else
  echo "couldn't raise the $dev packet size from $have to $want"
fi
exit 0
