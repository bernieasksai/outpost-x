#!/usr/bin/env python3
"""Assemble modular src/ files into a single self-contained index.html and stamp BUILD_ID."""
import hashlib
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src")
OUT = os.path.join(ROOT, "index.html")

JS_FILES = [
    "config.js",
    "audio.js",
    "map.js",
    "sim.js",
    "sprites.js",
    "render.js",
    "net.js",
    "main.js",
]

def build():
    with open(os.path.join(SRC, "shell.html"), "r", encoding="utf-8") as f:
        shell = f.read()

    parts = []
    for name in JS_FILES:
        path = os.path.join(SRC, name)
        with open(path, "r", encoding="utf-8") as f:
            code = f.read()
        parts.append(f"// ===== {name} =====\n{code}")

    bundle = "\n\n".join(parts)
    if "/*__BUNDLE_JS__*/" not in shell:
        raise RuntimeError("Missing /*__BUNDLE_JS__*/ marker in src/shell.html")

    pre_stamp = shell.replace("/*__BUNDLE_JS__*/", bundle)
    build_id = hashlib.sha256(pre_stamp.encode("utf-8")).hexdigest()[:8]
    final_html = pre_stamp.replace("__BUILD_ID__", build_id)

    m = re.search(r"GAME_VERSION\s*=\s*['\"]([^'\"]+)['\"]", bundle)
    version = m.group(1) if m else "unknown"

    with open(OUT, "w", encoding="utf-8") as f:
        f.write(final_html)

    print(f"Built {OUT} ({len(final_html):,} bytes) | v{version} | BUILD {build_id}")
    return version, build_id

if __name__ == "__main__":
    build()
