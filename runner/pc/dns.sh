#!/bin/sh
# Adds two public DNS servers after the one WSL writes into /etc/resolv.conf.
# WSL's own DNS can time out (it did on a real PC: "Timeout while contacting
# DNS servers"). musl asks every listed server at once and takes the first
# answer, so WSL's server still wins where it works, and networks that block
# public DNS lose nothing. WSL rewrites the file when the distro starts, so
# start.sh runs this each time; lumina-pc.ps1 runs the same lines before setup.
f=/etc/resolv.conf
if [ -L "$f" ]; then c=$(cat "$f" 2>/dev/null); rm -f "$f"; printf '%s\n' "$c" >"$f"; fi
for ns in 1.1.1.1 8.8.8.8; do
  grep -q "^nameserver $ns\$" "$f" 2>/dev/null || echo "nameserver $ns" >>"$f"
done
exit 0
