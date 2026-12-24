"""Cuts the web fonts in src/fonts down to the letters this app uses. Usage: see src/fonts/README.md."""
import sys
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

LATIN = "".join(map(chr, range(32, 127))) + "\u00a0×’‘“”…–—−•°·"
FEATURES = ["kern", "liga", "tnum", "lnum", "ccmp", "locl", "mark", "mkmk", "calt", "rlig"]


def cut(source, name, text, limits, features):
    font = TTFont(source)
    options = Options()
    options.flavor, options.layout_features, options.name_IDs, options.notdef_outline, options.hinting = "woff2", features, ["*"], True, False
    subsetter = Subsetter(options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    font = instancer.instantiateVariableFont(font, limits)
    font.flavor = "woff2"
    font.save(f"src/fonts/{name}.woff2")
    missing = [c for c in text if ord(c) not in font.getBestCmap()]
    assert not missing, f"{name} has no {missing}"


latin, latin_ext, devanagari = sys.argv[1:4]
cut(latin, "anek-latin", LATIN, {"wght": (400, 800), "wdth": (80, 125)}, FEATURES)
cut(latin_ext, "anek-rupee", "₹", {"wght": (400, 800), "wdth": (80, 125)}, FEATURES)
cut(devanagari, "anek-hindi-headline", "भूख लगी है", {"wght": (400, 800)}, ["*"])
