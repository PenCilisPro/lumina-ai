# Set up your free Lumina VM

> **No free VM available?** Oracle's free servers are often full. You can
> run the same runner on your own Windows PC instead, in under 5 GB:
> [runner/pc/README.md](pc/README.md).

This gives Lumina Code (web, iPhone and Lumina Bot) a real Linux computer that
runs commands and keeps files. It uses Oracle Cloud's Always Free tier.

About 30 minutes. Written for Windows; nothing to install on your PC.

**What's free (Oracle's terms, checked December 2026):** one Arm VM with up to
2 CPUs and 12 GB of RAM, and 200 GB of disk, with no time limit. Oracle cut
this from 4 CPUs / 24 GB in 2026, so older guides are out of date. If a VM sits
almost completely idle for 7 days, Oracle can reclaim it; re-run step 4 if
that happens.

**Who can use it:** only the Lumina accounts you list in step 4. Keep it that
way. A VM that runs anyone's commands gets abused (crypto mining, spam), and
Oracle closes accounts for that.

---

## 1. Make an Oracle Cloud account (yours to do)

1. Go to <https://www.oracle.com/cloud/free/> and choose **Start for free**.
2. Pick a **home region** close to you (for Thailand: *Singapore* or *Japan
   East*). You can't change it later, and free VMs only run there.
3. Oracle asks for a card to check you're a real person. Always Free use isn't
   charged. Don't upgrade to *Pay As You Go* unless you choose to.

## 2. Create the VM

1. In the Oracle console: **☰ → Compute → Instances → Create instance**.
2. **Name:** `lumina`.
3. **Image and shape → Edit:**
   - Image: **Canonical Ubuntu 24.04** (not "Minimal").
   - Shape: **Ampere → VM.Standard.A1.Flex**, **2 OCPUs**, **12 GB** memory.
4. **Networking:** leave the defaults; make sure **Assign a public IPv4
   address** is on.
5. **Add SSH keys → Generate a key pair for me → Save private key.** Keep the
   `.key` file; it's the only way in.
6. **Boot volume:** tick *Specify a custom boot volume size* and enter **100**.
7. **Create.** Copy the **Public IP address** when it shows.

"Out of capacity"? Free Arm VMs are popular. Try again later, or pick another
*availability domain* in step 2.

## 3. Open ports 80 and 443

On the instance page: **Subnet link → Security → the Default Security List →
Add Ingress Rules**, then add two rules:

| Source CIDR | IP Protocol | Destination Port |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

(The setup script opens the VM's own firewall too.)

## 4. Run the setup script

Open **PowerShell** on your PC (Start → type *PowerShell*). Windows 10 and 11
include `ssh`.

```powershell
cd $HOME\Downloads
ssh -i .\ssh-key-YYYY-MM-DD.key ubuntu@YOUR.PUBLIC.IP
```

If Windows says the key's permissions are too open, run this once and retry:

```powershell
icacls .\ssh-key-YYYY-MM-DD.key /inheritance:r /grant:r "$($env:USERNAME):(R)"
```

Now you're on the VM. Paste this, with your own Lumina sign-in email:

```bash
git clone https://github.com/PenCilisPro/lumina-ai
sudo bash lumina-ai/runner/setup.sh --allow you@example.com
```

It takes about 10 minutes and ends with your runner's address, like
`https://129-146-1-2.sslip.io`. That free address needs no domain. To use your
own domain, point an A record at the VM and add `--domain vm.example.com`.

More accounts later: edit `/etc/lumina-runner.env`, then
`sudo systemctl restart lumina-runner`.

## 5. Connect Lumina to it

**Web:** Vercel → your `lumina-ai` project → **Settings → Environment
Variables** → add `LUMINA_RUNNER_URL` = the address from step 4 → **Redeploy**.
The Code tab's welcome then says it's running on your VM.

**iPhone (Lumina and Lumina Bot):** set `runnerURL` in
`ios/Lumina/Core/Config.swift` and `ios-bot/LuminaBot/Shared/Config.swift`
to the same address, then build.

## Good to know

- Each allowed account gets its own sandbox (a Docker container): its own
  `/workspace`, no access to the VM itself, capped CPU, memory, processes and
  disk, and no way to reach Oracle's internal metadata service.
- Commands need your OK in Lumina before they run, as on desktop, unless you
  turn on *Auto*.
- Sandboxes stop after 30 idle minutes; files stay. `/reset` in Code deletes
  your sandbox and its files.
- Logs: `journalctl -u lumina-runner -f`. Update: `cd lumina-ai && git pull &&
  sudo bash runner/setup.sh --allow you@example.com`.

## The VM's screen

Each sandbox also has a small Linux desktop (1280×800) with Chromium open.

- **Watch:** the monitor button in Code (or `/screen`), or **Your VM's screen**
  in Lumina Bot's + menu. It opens on its own when Lumina starts using the
  screen, so you see Lumina's cursor move and click.
- **Take control:** the button on the screen. Your taps and typing go to the
  VM, and Lumina waits until you press **Hand back**. Use this for sign-ins and
  anything with a password or a card; Lumina is told never to type those.
- **Lumina Bot:** Lumi proposes a screen task with a **Start** button; while
  it runs, the card has **Watch** and **Stop**.
- The desktop and browser need roughly half a gigabyte of memory per account (an estimate; not measured on a real VM yet) while
  open, and stop with the sandbox after 30 idle minutes.
- The web viewer is embedded from the runner, so the website's address must be
  in `LUMINA_RUNNER_ORIGINS` in `/etc/lumina-runner.env` (setup puts the
  default site there). If the runner sits behind another proxy, set
  `RUNNER_PUBLIC_URL` to its https address.
- Many sites block or show extra checks to cloud servers' addresses, so some
  pages won't load the way they do at home. Lumina reads the screen through a
  vision model, which is slower and less precise than its file and command
  tools, so it uses the screen only when a task needs a real browser.

## Opening it to all Lumina users (not done, on purpose)

Today the runner refuses anyone not on your list. Letting every signed-up user
run commands would need, at least: a paid-plan check, per-user usage quotas and
billing, network egress limits and abuse detection, stronger isolation than
Docker (gVisor or Firecracker), more than one free VM, and terms of use that
cover it. A shared screen adds more: a real browser on a cloud address is a
common tool for spam sign-ups and scraping, so it would also need per-user
browsing limits. Without those, one bad user can get your Oracle account closed.
