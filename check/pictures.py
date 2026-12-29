import os, struct, sys, zlib, math
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
W = H = 360
def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
for n in range(18):
    a = [(37 * n + 60) % 200 + 40, (91 * n + 20) % 200 + 40, (53 * n + 130) % 200 + 40]
    b = [(61 * n + 150) % 220 + 30, (17 * n + 90) % 220 + 30, (113 * n + 40) % 220 + 30]
    cx, cy, rad = 90 + 23 * n % 180, 80 + 41 * n % 170, 40 + 9 * n % 60
    rows = b""
    for y in range(H):
        row = bytearray([0])
        for x in range(W):
            t = y / H
            c = [int(a[i] * (1 - t) + b[i] * t) for i in range(3)]
            if (x - cx) ** 2 + (y - cy) ** 2 < rad ** 2: c = [min(255, v + 90) for v in c]
            if y > 260 + 30 * math.sin(x / 50 + n): c = [v // 3 for v in c]
            row += bytes(c)
        rows += bytes(row)
    open(f"{out}/p{n:02}.png", "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
