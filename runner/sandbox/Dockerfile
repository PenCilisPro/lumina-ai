# The computer each Lumina user gets on the VM: Debian with Node 22,
# Python 3 and git, plus a screen (Xvfb, Fluxbox, Chromium) that Lumina
# can look at and click, and that the user can watch or take over in the
# apps through VNC. One container per user, started by runner/server.js
# with CPU, memory, process and disk limits and no access to the VM's own
# files. Runs as the unprivileged "node" user (uid 1000).
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git ca-certificates curl python3 python3-pip python3-venv procps ripgrep less unzip \
      xvfb x11vnc x11-utils xdotool scrot fluxbox xterm socat \
      chromium fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-thai-tlwg \
 && rm -rf /var/lib/apt/lists/*

COPY tool.js computer.js desktop.sh /opt/lumina/

RUN mkdir -p /workspace /tmp/.lumina-jobs /tmp/.X11-unix \
 && chmod 1777 /tmp/.X11-unix \
 && chown node:node /workspace /tmp/.lumina-jobs \
 && chmod 0755 /opt/lumina/tool.js /opt/lumina/computer.js /opt/lumina/desktop.sh

USER node
WORKDIR /workspace
ENV HOME=/workspace LUMINA_CODE=1 GIT_TERMINAL_PROMPT=0 GIT_PAGER=cat PAGER=cat

CMD ["sleep", "infinity"]
