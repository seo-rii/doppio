# Rebuilding the glyph rasterizer

The committed [WebAssembly module](../../classes/fonts/freetype.wasm) uses FreeType 2.14.2, the version shipped by the pinned Corretto 21 and 25 Linux builds. Production and CI use the binary in `doppio.jar`. No native executable, directory grant, build tool or dynamic library is needed to draw text.

## Maintainer build

Use clang 21.1.8, wasm-ld 21.1.8, Node, and a WASI sysroot containing the wasm32-wasi libc, math and setjmp archives. The checked-in module was built with Ubuntu's `wasi-libc` package version `0.0~git20250726.3f7eb4c-4` (package SHA-256 `87c610c51c25220d6342345422842a70497f994e9b3d0b539e5f7f8ce23df864`). This can be unpacked locally with `dpkg-deb -x`. Point `WASI_SYSROOT` at its extracted `usr` directory.

From the project root, with an empty working directory in `$WORK`, verify the [upstream archive](https://download.savannah.gnu.org/releases/freetype/freetype-2.14.2.tar.xz) before extracting it.

```bash
curl -fL https://download.savannah.gnu.org/releases/freetype/freetype-2.14.2.tar.xz \
  -o "$WORK/freetype-2.14.2.tar.xz"
echo "4b62dcab4c920a1a860369933221814362e699e26f55792516d671e6ff55b5e1  $WORK/freetype-2.14.2.tar.xz" | sha256sum -c -
tar -xf "$WORK/freetype-2.14.2.tar.xz" -C "$WORK"
CC=clang-21 WASM_LD=wasm-ld-21 bash tasks/font-raster/build.sh \
  "$WORK/freetype-2.14.2" "$WASI_SYSROOT" "$WORK/freetype.wasm"
cmp classes/fonts/freetype.wasm "$WORK/freetype.wasm"
```

When updating dependencies, refresh the notices alongside the binary. The build selects the TrueType and CFF drivers, PostScript helpers, SFNT, autofit, grayscale and monochrome modules. The `outline` export decomposes unhinted quadratic and cubic contours on the same 26.6 device grid used by the JDK. A glyph path is capped at 1,048,576 32-bit words. It omits file and environment access, compressed streams and color bitmaps. The binary has no imports and its memory cannot grow beyond 64 MiB. A WebAssembly engine must support exception handling for the FreeType validation routines. Run `node ci/desktop_font_pixels.mjs` against the rebuilt CLI and browser to compare with both native JDKs.

## Notices

This software is based in part on the work of the FreeType Team. Portions of this software are copyright © 1996–2025 The FreeType Project (https://freetype.org/). All rights reserved. The module is distributed under the [FreeType Project License](../../classes/fonts/FreeType-LICENSE.txt) and includes [WASI libc](../../classes/fonts/WASI-libc-LICENSE.txt). The DejaVu font files have their [own license](../../classes/fonts/LICENSE.txt).
