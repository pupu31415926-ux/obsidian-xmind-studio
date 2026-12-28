"""Runs the browser test suite; exits non-zero if any check fails.

Needs Python Playwright (pip install playwright) and a Chrome/Chromium binary
(set CHROME=/path/to/chrome if it is not /usr/bin/google-chrome).
Build the harness first: node test/build.mjs
"""
import os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SUITES = ["interact", "v2", "v3", "v4", "v5", "zoom", "sheets", "formats", "clip", "export_check", "jitter", "v6", "view_safety", "panel", "robust", "plugin", "align_fonts", "integrity"]
SUITES += [s for s in os.environ.get("EXTRA_SUITES", "").split(",") if s]

failed = 0
for name in SUITES:
    r = subprocess.run([sys.executable, os.path.join(HERE, name + ".py")], capture_output=True, text=True, timeout=600)
    out = r.stdout + r.stderr
    lines = [l for l in out.splitlines() if l.startswith(("PASS", "FAIL")) or "PAGEERROR" in l or "Traceback" in l]
    bad = r.returncode != 0 or any(l.startswith("FAIL") or "PAGEERROR" in l or "Traceback" in l for l in lines)
    print(("✗ " if bad else "✓ ") + name)
    for l in lines:
        if not l.startswith("PASS"):
            print("    " + l)
    if bad:
        failed += 1
        if r.returncode != 0:
            print("\n".join("    " + l for l in out.splitlines()[-15:]))
print(f"\n{len(SUITES) - failed}/{len(SUITES)} suites passed")
sys.exit(1 if failed else 0)
