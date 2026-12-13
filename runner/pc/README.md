# Lumina runner on your own Windows PC

This gives Lumina Code (web, iPhone) and Lumina Bot a Linux computer that
runs on your PC instead of a cloud VM. It's free, much stronger than any
free VM, and works whenever your PC is on and signed in.

It runs in its own small WSL distro called **lumina** (Alpine Linux). That
distro is the sandbox: it can't see your Windows drives or start Windows
programs, and Lumina's commands run in it as an unprivileged user with a
2 GB memory cap. Lumina reaches it at a fixed `https://lumina.<name>.ts.net`
address through Tailscale Funnel, so there are no router ports to open.

## How it stays under 5 GB, for good

| Part | Size | How it's capped |
|---|---|---|
| The distro's virtual disk (everything below lives in it) | what's written below | Lumina can't write anywhere else; `wsl --manage lumina --resize 4GB` is tried too, but some WSL versions (3.0.5 among them) can't shrink a new disk |
| System: Alpine, Node, Chromium, fonts, Tailscale, runner | 1.3 GB (measured) | root-only, nothing installs on its own; a check warns past 3.3 GB |
| Your workspace (files Lumina makes) | 2 GB max | a fixed-size disk image; full means full |
| Temp files | 0 on disk | `/tmp` is in memory (512 MB) |
| Logs | a few MB | trimmed to 1 MB each every 30 minutes |
| Browser cache on the screen | inside the workspace | Chromium's cache is capped at 60 MB |
| On Windows: this script and a Startup shortcut | under 1 MB | |
| WSL itself, if you don't have it yet | about 0.3 GB | Windows component |

Worst case is about **4.3 GB**. The cap doesn't rest on WSL: Lumina's
sandbox user can write only to the fixed 2 GB workspace and to `/tmp` in
memory, so nothing it does can grow the disk. The disk file only grows to
what's actually written, so it usually sits nearer 1.5 GB.
`.\lumina-pc.ps1 status` shows the real size of the disk file.

## Background mode (#24) vs this runner

They don't clash: neither listens on the same port or touches the other's
files, and you can use both.

- **Background mode** (Lumina desktop app, "Runs on: your computer"): works
  in real Windows folders you allow. Good for your own projects.
- **This runner**: a separate Linux computer with a screen Lumina can
  click, that can't touch your Windows files. It's what the iPhone
  Code tab and Lumina Bot use. Good for anything you'd rather keep away
  from your real files.

## Set it up (about 15 minutes)

You need Windows 10 or 11 and WSL 2.5 or newer. If you've never used WSL,
first run this in **PowerShell as administrator**, then restart:

```powershell
wsl --install --no-distribution
```

Then, in a normal PowerShell window:

```powershell
cd $HOME\Downloads
irm https://raw.githubusercontent.com/PenCilisPro/lumina-ai/main/runner/pc/lumina-pc.ps1 -OutFile lumina-pc.ps1
powershell -ExecutionPolicy Bypass -File .\lumina-pc.ps1 install -Allow you@example.com
```

Use your Lumina sign-in email. Along the way it:

1. Downloads Alpine Linux (4 MB, checksum checked) and makes the `lumina`
   distro in `%LOCALAPPDATA%\Lumina\wsl`.
2. Asks to restart WSL for a moment to try capping the disk at 4 GB. If
   your WSL can't, it says so; that's fine (see above).
3. Installs the runner (about 10 minutes).
4. Shows a **Tailscale sign-in link**. Open it and sign in with any free
   account (Google works).
5. May show a second link to **turn on Funnel**. Open it and press Enable.
6. Adds a shortcut to your Startup folder, so it starts each time you sign
   in to Windows, and starts it now.

At the end it prints your address, like `https://lumina.tail1234.ts.net`.

### Then, once

1. **Tailscale key expiry:** at <https://login.tailscale.com/admin/machines>,
   open the `lumina` machine's menu and choose **Disable key expiry**.
   Otherwise the address stops working after 180 days.
2. **Web:** in Vercel, set `LUMINA_RUNNER_URL` to your address and redeploy.
3. **iPhone apps:** set `runnerURL` in `ios/Lumina/Core/Config.swift` and
   `ios-bot/LuminaBot/Shared/Config.swift` to the same address.

If an install stops partway, fix what it says and run the same install
line again: it finds the `lumina` distro and picks up where it stopped.
`.\lumina-pc.ps1 update` also finishes the last steps (the Startup
shortcut, starting it and showing the address) once setup has run.

## Every day

```powershell
.\lumina-pc.ps1 status      # address, running or not, disk use
.\lumina-pc.ps1 start       # start now (it also starts when you sign in)
.\lumina-pc.ps1 stop
.\lumina-pc.ps1 update      # new runner code; keeps your files and sign-ins
.\lumina-pc.ps1 uninstall   # removes the distro, its disk and the shortcut
```

## Good to know

- WSL's own DNS sometimes times out. The distro also lists two public DNS
  servers (1.1.1.1 and 8.8.8.8) next to WSL's, and asks all of them at once,
  so a slow one doesn't stop it. Downloads during setup get three tries.

- The https address can stall during the secure handshake when WSL's
  network link uses packets smaller than 1500 bytes (a VPN adapter on
  Windows can cause that; one real PC had 1280). Each start raises the link
  to 1500 if it's lower, and `status` shows the size as "Packet size". All
  WSL 2 distros on the PC share that link, so they get 1500 too until WSL
  restarts. To keep WSL's own size, set `LUMINA_MTU=off` in
  `/etc/lumina/runner.env` in the distro (or a number to use instead).

- Lumina can only use it while the PC is on and you're signed in. If the PC
  sleeps, the apps say your computer isn't available.
- `wsl --shutdown` stops it too. `.\lumina-pc.ps1 start` brings it back.
- One owner: the first allowed Lumina account to use it claims it.
- The screen (Chromium) uses up to about 1 GB of memory while it's open,
  and closes after 30 idle minutes.
- Tailscale Funnel is free and in beta. It has bandwidth limits that
  Tailscale doesn't publish, so a long screen session can be slower than
  commands.
