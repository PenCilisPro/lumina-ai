# The computer each Lumina user gets on the VM: Debian with Node 22,
# Python 3 and git. One container per user, started by runner/server.js
# with CPU, memory, process and disk limits and no access to the VM's
# own files. Runs as the unprivileged "node" user (uid 1000).
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git ca-certificates curl python3 python3-pip python3-venv procps ripgrep less unzip \
 && rm -rf /var/lib/apt/lists/*

COPY tool.js /opt/lumina/tool.js

RUN mkdir -p /workspace /tmp/.lumina-jobs \
 && chown node:node /workspace /tmp/.lumina-jobs \
 && chmod 0755 /opt/lumina/tool.js

USER node
WORKDIR /workspace
ENV HOME=/workspace LUMINA_CODE=1 GIT_TERMINAL_PROMPT=0 GIT_PAGER=cat PAGER=cat

CMD ["sleep", "infinity"]
