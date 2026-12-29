"""Makes desktop/lib/voice/data/ from its sources (only needed to update them):

    python3 desktop/scripts/voice-data.py <FastThaiG2P clone> <misaki data folder> <voices-v1.0.bin>

  th.tsv.gz      Thai word, its sounds (FastThaiG2P data/ipa.json, Apache-2.0)
  en.tsv.gz      English word, its sounds (misaki us_gold + us_silver, Apache-2.0)
  voice-*.bin    what each English voice sounds like (Kokoro-82M, Apache-2.0),
                 510 x 256 half-precision numbers
"""
import gzip, json, sys
from pathlib import Path
import numpy as np

thai, misaki, voices = map(Path, sys.argv[1:4])
out = Path(__file__).resolve().parent.parent / "lib" / "voice" / "data"
sys.path.insert(0, str(thai))
from fastthaig2p.kokoro import ipa_to_kokoro  # noqa: E402


def save(name, words):
    text = "\n".join(f"{w}\t{p}" for w, p in sorted(words.items()))
    (out / name).write_bytes(gzip.compress(text.encode(), 9, mtime=0))


save("th.tsv.gz", {w: ipa_to_kokoro(p) for w, p in json.loads((thai / "data" / "ipa.json").read_text("utf8")).items()})

en = {}
for name in ["us_silver.json", "us_gold.json"]:
    for word, sound in json.loads((misaki / name).read_text("utf8")).items():
        sound = sound["DEFAULT"] if isinstance(sound, dict) else sound
        if sound:
            en[word] = sound
save("en.tsv.gz", en)

pack = np.load(voices)
for v in ["af_heart", "af_bella", "af_sarah", "am_fenrir", "am_michael", "am_puck",
          "af_nicole", "af_aoede", "af_kore", "am_onyx", "bf_emma", "bm_george"]:
    (out / f"voice-{v}.bin").write_bytes(pack[v].astype("<f2").tobytes())
