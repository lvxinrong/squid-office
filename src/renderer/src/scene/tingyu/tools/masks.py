"""Offline 1-bit alpha tests for the three HD atlases. No changes to the PNGs."""
import base64
import gzip
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

art = Path(__file__).resolve().parents[1] / "art"
out = {}
for name in ("actors", "room", "moments"):
    path = art / f"{name}.png"
    with Image.open(path) as image:
        alpha = np.asarray(image.getchannel("A"))
    pixels = alpha.ravel() >= 128
    packed = np.packbits(pixels, bitorder="little")
    compressed = gzip.compress(packed.tobytes(), compresslevel=9, mtime=0)
    decoded = np.frombuffer(gzip.decompress(compressed), dtype=np.uint8)
    restored = np.unpackbits(decoded, bitorder="little")[:pixels.size]
    assert np.array_equal(pixels, restored)
    out[name] = dict(width=alpha.shape[1], height=alpha.shape[0],
                     data=base64.b64encode(compressed).decode("ascii"))
    print(name, "pixels", pixels.size, "bits set", int(pixels.sum()),
          "packed bytes", packed.size, "gzip bytes", len(compressed))

target = art / "masks.json"
if "--check" in sys.argv:
    current = json.loads(target.read_text())
    for name, expected in out.items():
        actual = current[name]
        assert (actual["width"], actual["height"]) == (expected["width"], expected["height"])
        def raw(item):
            return gzip.decompress(base64.b64decode(item["data"], validate=True))
        assert raw(actual) == raw(expected), name
    print("shipping mask bits match all atlases")
else:
    target.write_text(json.dumps(out, separators=(",", ":")) + "\n")
print("json bytes", target.stat().st_size)
