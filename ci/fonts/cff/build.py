"""Rebuild curves.otf with fontTools 4.62.1. All glyph designs are original."""

from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen

# A contour starts with an absolute position. The remaining elements are
# line endpoints or the two controls and endpoint of a cubic Bezier segment.
glyphs = {
    ".notdef": (500, 45, [[(45, 0), (45, 660), (455, 660), (455, 0)]]),
    "space": (260, 0, []),
    "A": (650, 20, [
        [(20, 0), (240, 690), (395, 690), (630, 0), (515, 0),
         (458, 172), (190, 172), (137, 0)],
        [(225, 278), (422, 278), (319, 605)],
    ]),
    "O": (720, 41, [
        [(360, -15), (559, -15, 679, 120, 679, 346), (679, 572, 559, 707, 360, 707),
         (161, 707, 41, 572, 41, 346), (41, 120, 161, -15, 360, -15)],
        [(360, 84), (226, 84, 163, 193, 163, 346), (163, 499, 226, 608, 360, 608),
         (494, 608, 557, 499, 557, 346), (557, 193, 494, 84, 360, 84)],
    ]),
    "S": (605, 34, [
        [(34, 116), (120, 14, 195, -17, 322, -17), (470, -17, 567, 71, 567, 189),
         (567, 421, 161, 347, 161, 513), (161, 625, 346, 665, 466, 523),
         (541, 595), (424, 755, 48, 768, 48, 506), (48, 250, 454, 328, 454, 177),
         (454, 50, 228, 34, 104, 184)],
    ]),
    "i": (257, 75, [
        [(75, 0), (75, 480), (182, 480), (182, 0)],
        [(75, 588), (75, 695), (182, 695), (182, 588)],
    ]),
}

builder = FontBuilder(1000, isTTF=False)
builder.setupGlyphOrder(list(glyphs))
builder.setupCharacterMap({32: "space", **{ord(c): c for c in "AOSi"}})
builder.setupNameTable({
    "familyName": "Doppio Cubic Probe",
    "styleName": "Regular",
    "psName": "DoppioCubicProbe-Regular",
    "fullName": "Doppio Cubic Probe Regular",
    "version": "Version 1.000",
})
charstrings = {}
for name, (width, _, polygons) in glyphs.items():
    pen = T2CharStringPen(width, None)
    for polygon in polygons:
        pen.moveTo(polygon[0])
        for segment in polygon[1:]:
            if len(segment) == 2:
                pen.lineTo(segment)
            else:
                pen.curveTo(segment[:2], segment[2:4], segment[4:])
        pen.closePath()
    charstrings[name] = pen.getCharString()

builder.setupCFF("DoppioCubicProbe-Regular", {
    "FullName": "Doppio Cubic Probe Regular",
    "FamilyName": "Doppio Cubic Probe",
    "Weight": "Regular",
}, charstrings, {"BlueValues": [-17, 0, 480, 490, 690, 707], "StdHW": 100, "StdVW": 107})
builder.setupHorizontalMetrics({k: (v[0], v[1]) for k, v in glyphs.items()})
builder.setupHorizontalHeader(ascent=800, descent=-200)
builder.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
builder.setupPost()
builder.font["head"].created = builder.font["head"].modified = 3786912000
builder.font.recalcTimestamp = False
builder.save(Path(__file__).with_name("curves.otf"))
