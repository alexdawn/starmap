"""Shared locations for the lore tools. Downloads and intermediates live in data/lore/ (gitignored)."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
W = str(ROOT / "data" / "lore")          # work dir; scripts use W + "/file"
DATA = str(ROOT / "data")
LORE_OUT = ROOT / "public" / "lore"
ALIEN_DOC = W + "/alien_doc.txt"

Path(W, "bt").mkdir(parents=True, exist_ok=True)

# Typos in the source doc that break coordinate parsing.
ALIEN_DOC_FIXES = {"(34.212.5)": "(34.2, 12.5)"}


def alien_doc_lines():
    for line in open(ALIEN_DOC, encoding="utf-8-sig"):
        for bad, good in ALIEN_DOC_FIXES.items():
            line = line.replace(bad, good)
        yield line
