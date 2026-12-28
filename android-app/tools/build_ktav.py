#!/usr/bin/env python3
"""
База почерка для телефона: признаки всех образцов my_ktav/ одним файлом (www/check/ktav.npz).
Картинки образцов в приложение не кладутся — только признаки (float16, ~1 КБ на букву).

    python tools/build_ktav.py [папка my_ktav] [куда]
"""
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
import ktav_core as kc  # noqa: E402


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "my_ktav"
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "android-app" / "www" / "check" / "ktav.npz"
    samples = kc.load_samples(src, cache=False)
    if not samples:
        sys.exit(f"в {src} нет образцов почерка")
    out.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(out, version=kc.DESC_VERSION,
                        letters=np.array([s[0] for s in samples]),
                        V=np.stack([s[2] for s in samples]).astype(np.float16),
                        LA=np.array([s[3] for s in samples], np.float32))
    print(f"{out}: образцов {len(samples)}, {out.stat().st_size // 1024} КБ")


if __name__ == "__main__":
    main()
