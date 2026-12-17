"""Give the bundled Cairo font a glyph for every Arabic isolated form.

The PDF reports shape Arabic themselves (src/lib/arabicShaper.js) and hand
jsPDF presentation forms (U+FE70-U+FEFF). The bundled Cairo build mapped the
initial, medial and final forms but none of the isolated ones, so every
isolated letter vanished from the PDFs: the alef of "ال" at the start of a
word, a final taa marbuta after a non-joining letter, and so on ("المدة"
printed as "مد"). An isolated form looks the same as the plain letter, so
this points each missing isolated code at the plain letter's glyph.

    python3 -m pip install fonttools
    python3 scripts/cairo-isolated-forms.py
"""
import base64, io, re, sys
from pathlib import Path
from fontTools.ttLib import TTFont

SRC = Path(__file__).resolve().parent.parent / "src" / "assets" / "cairoFont.js"
js = SRC.read_text(encoding="utf-8")
m = re.search(r'export const CAIRO_B64 = "([^"]+)";', js)
font = TTFont(io.BytesIO(base64.b64decode(m.group(1))))

# isolated presentation form -> plain letter (same table as arabicShaper.js)
ISO = {
    0xFE80: 0x0621, 0xFE81: 0x0622, 0xFE83: 0x0623, 0xFE85: 0x0624, 0xFE87: 0x0625,
    0xFE89: 0x0626, 0xFE8D: 0x0627, 0xFE8F: 0x0628, 0xFE93: 0x0629, 0xFE95: 0x062A,
    0xFE99: 0x062B, 0xFE9D: 0x062C, 0xFEA1: 0x062D, 0xFEA5: 0x062E, 0xFEA9: 0x062F,
    0xFEAB: 0x0630, 0xFEAD: 0x0631, 0xFEAF: 0x0632, 0xFEB1: 0x0633, 0xFEB5: 0x0634,
    0xFEB9: 0x0635, 0xFEBD: 0x0636, 0xFEC1: 0x0637, 0xFEC5: 0x0638, 0xFEC9: 0x0639,
    0xFECD: 0x063A, 0xFED1: 0x0641, 0xFED5: 0x0642, 0xFED9: 0x0643, 0xFEDD: 0x0644,
    0xFEE1: 0x0645, 0xFEE5: 0x0646, 0xFEE9: 0x0647, 0xFEED: 0x0648, 0xFEEF: 0x0649,
    0xFEF1: 0x064A,
}
added = 0
for table in font["cmap"].tables:
    if not table.isUnicode():
        continue
    for iso, base in ISO.items():
        if iso not in table.cmap and base in table.cmap:
            table.cmap[iso] = table.cmap[base]
            added += 1
out = io.BytesIO(); font.save(out)
b64 = base64.b64encode(out.getvalue()).decode("ascii")
SRC.write_text(js[: m.start(1)] + b64 + js[m.end(1):], encoding="utf-8")
print(f"added {added} cmap entries")
sys.exit(0 if added else 1)
