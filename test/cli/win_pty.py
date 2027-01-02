"""Drives `lumina` in a real Windows console (ConPTY) against the stand-in
backend in mock-server.js, reads the screen back with a terminal emulator
and checks it. Run by .github/workflows/cli-windows.yml on windows-latest.

Two runs: with WT_SESSION set (Windows Terminal: fancy glyphs) and without
(the old console host path: plain glyphs). Each saves screen text and a
PNG under cli-screens/.

Needs: pip install pywinpty pyte pillow
On Linux and macOS it runs too, with ptyprocess in pywinpty's place.
"""
import base64, concurrent.futures, json, os, queue, subprocess, sys, tempfile, threading, time

import pyte
try:
    from winpty import PtyProcess
except ImportError:
    from ptyprocess import PtyProcessUnicode as PtyProcess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "cli-screens")
COLS, ROWS = 100, 40
os.makedirs(OUT, exist_ok=True)
pool = concurrent.futures.ThreadPoolExecutor(4)


def b64(o):
    return base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")


TOKEN = b64({"alg": "HS256"}) + "." + b64({"email": "pencil@example.com", "user_metadata": {"full_name": "PenCil"}}) + ".sig"


def run(name, extra_env, steps):
    home = tempfile.mkdtemp(prefix="lumina-home-")
    env = dict(os.environ)
    env.pop("WT_SESSION", None)
    env.update({
        "LUMINA_URL": "http://127.0.0.1:8811", "LUMINA_TOKEN": TOKEN, "LUMINA_MODEL": "",
        "USERPROFILE": home, "HOME": home,
    })
    env.update(extra_env)
    proc = PtyProcess.spawn(["node", os.path.join(ROOT, "bin", "lumina.js")], dimensions=(ROWS, COLS), env=env, cwd=home)
    q = queue.Queue()

    def reader():
        while True:
            try:
                d = proc.read(4096)
            except EOFError:
                break
            except Exception:
                break
            if d:
                q.put(d)

    threading.Thread(target=reader, daemon=True).start()
    screen = pyte.Screen(COLS, ROWS)
    stream = pyte.Stream(screen)
    raw = []

    def pump(t):
        end = time.time() + t
        while time.time() < end:
            try:
                d = q.get(timeout=0.05)
            except queue.Empty:
                continue
            raw.append(d)
            stream.feed(d)

    for delay, keys in steps:
        pump(delay)
        if keys:
            proc.write(keys)
    pump(1.0)
    text = "\n".join(line.rstrip() for line in screen.display).rstrip()
    with open(os.path.join(OUT, name + ".txt"), "w", encoding="utf-8") as f:
        f.write(text + "\n")
    with open(os.path.join(OUT, name + ".raw.txt"), "w", encoding="utf-8") as f:
        f.write("".join(raw))
    png(screen, os.path.join(OUT, name + ".png"))
    try:
        proc.terminate(force=True)
    except Exception:
        pass
    print("=" * 20, name, "=" * 20)
    print(text)
    return text, "".join(raw)


# every screen is its own process: several at once, then the checks read them in order
later = {}
def plan(name, env, steps):
    later[name] = pool.submit(run, name, env, steps)
def done(name):
    return later[name].result()


def png(screen, path):
    from PIL import Image, ImageDraw, ImageFont
    fonts = "C:\\Windows\\Fonts\\" if os.name == "nt" else ""
    def load(names, size=15):
        for n in names:
            try:
                return ImageFont.truetype(fonts + n, size)
            except OSError:
                continue
        return ImageFont.load_default()
    F, FB = load(["consola.ttf", "DejaVuSansMono.ttf"]), load(["consolab.ttf", "consola.ttf", "DejaVuSansMono-Bold.ttf"])
    FX = load(["seguisym.ttf", "LeelawUI.ttf", "tahoma.ttf", "DejaVuSansMono.ttf"])
    cw, ch = 9, 19
    BG, FG = (19, 19, 22), (228, 228, 234)
    img = Image.new("RGB", (COLS * cw + 24, ROWS * ch + 24), BG)
    d = ImageDraw.Draw(img)
    def col(c, dflt):
        if c == "default":
            return dflt
        if len(c) == 6:
            try:
                return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))
            except ValueError:
                pass
        return dflt
    for y in range(ROWS):
        row = screen.buffer[y]
        for x in range(COLS):
            c = row[x]
            fg, bg = col(c.fg, FG), col(c.bg, BG)
            if c.reverse:
                fg, bg = bg, fg
            px, py = 12 + x * cw, 12 + y * ch
            if bg != BG:
                d.rectangle([px, py, px + cw - 1, py + ch - 1], fill=bg)
            if not c.data.strip():
                continue
            if c.data == "\u2580":
                d.rectangle([px, py, px + cw - 1, py + ch // 2 - 1], fill=fg); continue
            if c.data == "\u2584":
                d.rectangle([px, py + ch // 2, px + cw - 1, py + ch - 1], fill=fg); continue
            f = (FB if c.bold else F) if ord(c.data[0]) < 0x2500 else FX
            d.text((px, py + 1), c.data, font=f, fill=fg)
    img.save(path)


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")   # the runner's console is cp1252
    mock = subprocess.Popen(["node", os.path.join(ROOT, "test", "cli", "mock-server.js")], env=dict(os.environ, PORT="8811"))
    time.sleep(1.5)
    failures = []
    def check(cond, what):
        print(("ok   " if cond else "FAIL ") + what)
        if not cond:
            failures.append(what)
    try:
        chat = [[4, ""], [0.3, "write a script that counts lines"], [0.3, "\r"], [5, ""], [0.3, "\x1b[Z"], [1, ""]]
        for name, env in (("windows-terminal", {"WT_SESSION": "ci"}), ("old-console", {})):
            plan(name, env, chat)
        down, up = "\x1b[B", "\x1b[A"
        for name, env in (("questions", {"WT_SESSION": "ci"}), ("questions-old-console", {})):
            begin = [[4, ""], [0.3, "plan a trip"], [0.3, "\r"]]
            plan(name + "-1", env, begin + [[2, down]])
            first = begin + [[2, down], [0.3, "\r"], [0.5, " "], [0.3, down], [0.2, down], [0.2, " "], [0.2, down], [0.2, "quiet caf\u00e9s"]]
            plan(name + "-2", env, first)
            plan(name + "-3", env, first + [[0.3, "\r"], [0.8, ""]])
            plan(name + "-4", env, first + [[0.3, "\r"], [5, ""]])
            plan(name + "-5", env, first + [[0.3, "\r"], [5, "/continue"], [0.3, "\r"], [3, ""]])
        plan("questions-esc", {"WT_SESSION": "ci"}, [[4, ""], [0.3, "plan a trip"], [0.3, "\r"], [2, "\x1b"], [1, "hi"]])
        plan("menu-and-exit", {"WT_SESSION": "ci"}, [[4, ""], [0.3, "/"], [1, ""]])

        for name, env in (("windows-terminal", {"WT_SESSION": "ci"}), ("old-console", {})):
            text, raw = done(name)
            check("Lumina Code v" in text, name + ": header shows the name and version")
            check("PenCil:" in text, name + ": your message is headed by your name")
            check("Lumina:" in text, name + ": the answer is headed by Lumina")
            check("How it works" in text and "readline" in text, name + ": the answer streamed in as markdown")
            check("web search mode on" in text, name + ": shift+tab switched the mode")
            check("\u0e20\u0e32\u0e29\u0e32\u0e44\u0e17\u0e22" in raw, name + ": Thai text reached the console")
            if name == "old-console" and os.name == "nt":
                check("\u276f" not in raw and "\u2726" not in raw, name + ": plain glyphs only (no \u276f or \u2726)")
            else:
                check("\u276f" in raw, name + ": fancy prompt glyph")
        # questions with the arrow keys, then the checklist, then /continue
        for name, env in (("questions", {"WT_SESSION": "ci"}), ("questions-old-console", {})):
            text, raw = done(name + "-1")
            check("Question 1 of 2" in text and "Who is coming?" in text and "slower mornings" in text, name + ": asks")
            check("```" not in text and "Q:" not in text, name + ": the block isn't shown")
            text, raw = done(name + "-2")
            check("Question 2 of 2" in text and "pick any" in text and "quiet caf\u00e9s" in text, name + ": the next one, with several answers and your own")
            text, raw = done(name + "-3")
            check("Who is coming? \u2192 Friends" in text and "What matters most? \u2192 Food, Nature, quiet caf\u00e9s" in text, name + ": your answers are your message")
            check("0 of 3 done" in raw and "1 of 3 done" in raw, name + ": the checklist is ticked while it writes")      # every screen it drew
            text, raw = done(name + "-4")
            check("2 of 3 done" in text and "1 step left" in text and "[[" not in text, name + ": a part that wasn't written stays open")
            check(text.count("Checklist") == 1, name + ": one checklist, not a trail of them")
            text, raw = done(name + "-5")
            check("all done" in text and "/continue" in text, name + ": /continue does the rest")
        text, raw = done("questions-esc")
        check("Question 1" not in text and "hi" in text, "esc puts the questions away")
        # the slash menu and Ctrl+C twice to exit
        text, raw = done("menu-and-exit")
        check("/model" in text and "/status" in text, "slash menu lists the commands")
    finally:
        mock.kill()
    if failures:
        print("\n%d check(s) failed" % len(failures))
        sys.exit(1)
    print("\nall checks passed")


if __name__ == "__main__":
    main()
