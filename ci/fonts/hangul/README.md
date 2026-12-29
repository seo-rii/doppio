# Korean test face

`hangul.ttf` is a 19,228-byte TrueType subset of [NanumGothic Regular](https://github.com/google/fonts/tree/1c96438dec81b2b5078557d91315e31fb29b9462/ofl/nanumgothic), version 3.020. The source font is copyright NHN Corporation. See [OFL.txt](OFL.txt) for the upstream copyright notice, reserved names and SIL Open Font License 1.1. The modified face is named **Doppio Hangul Probe** and remains under the same license.

Only the pixel comparison uses the subset. It is loaded explicitly through `Font.createFont` in the test class path. The fixture is absent from the runtime font search path, bootstrap JAR and npm package. CI reads the committed file and checks its digest without downloading or generating a font.

## Reproduction

Use Python 3 and fonttools 4.62.1 in an isolated environment. The script reduces the character map, preserves TrueType outlines and hints, renames the face, and keeps the original copyright and trademark records.

```sh
cd ci/fonts/hangul
curl -fL https://raw.githubusercontent.com/google/fonts/1c96438dec81b2b5078557d91315e31fb29b9462/ofl/nanumgothic/NanumGothic-Regular.ttf -o "$WORK/source.ttf"
python3 subset_font.py "$WORK/source.ttf"
echo "12dd9589ab3d5527a718501c105233e6eb5deb8e7a3393fb3ca80be3698309eb  hangul.ttf" | sha256sum -c -
```

The source SHA-256 is `76f45ef4a6bcff344c837c95a7dcc26e017e38b5846d5ae0cdcb5b86be2e2d31`. The generator verifies it before parsing the font. The bundled license differs from the upstream text only by trailing whitespace.
