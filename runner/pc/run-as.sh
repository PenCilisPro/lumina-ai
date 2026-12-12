#!/bin/sh
# Lumina runner, PC version: run one command as the unprivileged "lumina"
# user, inside the "lumina" cgroup (memory, CPU and process limits) when
# the kernel has one. The runner (root) calls this for every tool.
CG=/sys/fs/cgroup/lumina
[ -w "$CG/cgroup.procs" ] && echo $$ > "$CG/cgroup.procs" 2>/dev/null
ulimit -u 512 2>/dev/null
# Alpine keeps su-exec in /sbin, which the runner's PATH leaves out.
for SU in /sbin/su-exec /usr/sbin/su-exec /usr/bin/su-exec; do
  [ -x "$SU" ] && exec "$SU" lumina "$@"
done
echo "run-as: su-exec is missing (apk add su-exec)" >&2
exit 127
