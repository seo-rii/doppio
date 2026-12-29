"""Regenerate the small Korean rendering fixture with fonttools 4.62.1."""

import hashlib
from pathlib import Path
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

source = Path(sys.argv[1])
assert hashlib.sha256(source.read_bytes()).hexdigest() == (
    "76f45ef4a6bcff344c837c95a7dcc26e017e38b5846d5ae0cdcb5b86be2e2d31"
)
font = TTFont(source, recalcTimestamp=False)
options = subset.Options()
options.name_IDs = [0, 5, 7, 8, 9, 11, 12]
options.name_languages = [0x409]
options.notdef_outline = True
converter = subset.Subsetter(options=options)
converter.populate(text="한글가나다라마바사아자차카타파하대한민국서울안녕하세요세상글꼴값힣테스트A0 !")
converter.subset(font)
names = font["name"]
for name_id, value in {
    1: "Doppio Hangul Probe",
    2: "Regular",
    3: "Doppio Hangul Probe Regular 1.0",
    4: "Doppio Hangul Probe Regular",
    6: "DoppioHangulProbe-Regular",
    13: "This modified subset is licensed under the SIL Open Font License, Version 1.1.",
    14: "https://openfontlicense.org/",
}.items():
    names.setName(value, name_id, 3, 1, 0x409)
font.save(Path(__file__).with_name("hangul.ttf"))
