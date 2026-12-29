"""Build separate OpenType hdmx tables for Doppio's unmodified bundled faces.

Only maintainers refreshing the font data need FreeType and Python. The guest
uses these checked-in device metrics without loading any host font library.
"""

import ctypes as c
from ctypes.util import find_library
from pathlib import Path
import struct

FONTS = Path(__file__).resolve().parents[1] / "classes" / "fonts"
SIZES = range(2, 97)
FT_LOAD_TARGET_MONO = 2 << 16
ft = c.CDLL(find_library("freetype") or "libfreetype.so.6")


def check(status):
    if status:
        raise RuntimeError(f"FreeType error {status}")


def glyph_count(data):
    count = struct.unpack_from(">H", data, 4)[0]
    for i in range(count):
        tag, _, offset, _ = struct.unpack_from(">4sIII", data, 12 + 16 * i)
        if tag == b"maxp":
            return struct.unpack_from(">H", data, offset + 4)[0]
    raise ValueError("TrueType maxp table missing")


def device_metrics(library, source):
    count = glyph_count(source.read_bytes())
    stride = (count + 2 + 3) & ~3
    result = bytearray(struct.pack(">HHI", 0, len(SIZES), stride))
    face = c.c_void_p()
    check(ft.FT_New_Face(library, bytes(source), 0, c.byref(face)))
    try:
        advances = (c.c_long * count)()
        for pixels in SIZES:
            check(ft.FT_Set_Pixel_Sizes(face, 0, pixels))
            check(ft.FT_Get_Advances(face, 0, count, FT_LOAD_TARGET_MONO, advances))
            # FT_Fixed uses 16.16 units. Device records contain unsigned bytes.
            widths = bytes(a >> 16 for a in advances)
            result.extend((pixels, max(widths)))
            result.extend(widths)
            result.extend(bytes(stride - count - 2))
    finally:
        check(ft.FT_Done_Face(face))
    return result


def main():
    library = c.c_void_p()
    check(ft.FT_Init_FreeType(c.byref(library)))
    try:
        version = [c.c_int() for _ in range(3)]
        ft.FT_Library_Version(library, *(c.byref(part) for part in version))
        print("FreeType", ".".join(str(part.value) for part in version))
        for name in ("DejaVuSans", "DejaVuSansMono", "DejaVuSerif"):
            for suffix in ("", "-Bold"):
                source = FONTS / (name + suffix + ".ttf")
                data = device_metrics(library, source)
                source.with_suffix(".hdmx").write_bytes(data)
                print(source.name, len(data))
    finally:
        check(ft.FT_Done_FreeType(library))


if __name__ == "__main__":
    main()
