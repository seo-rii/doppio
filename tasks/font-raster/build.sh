#!/usr/bin/env bash
# Build a memory-only OpenType rasterizer from FreeType 2.14.2. The caller
# supplies the source tree, a clang with wasm-ld, and a local WASI sysroot.
set -euo pipefail
source_root="$(cd "$1" && pwd)"
sysroot="$(cd "$2" && pwd)"
destination="$(cd "$(dirname "$3")" && pwd)/$(basename "$3")"
compiler="${CC:-clang}"
linker="${WASM_LD:-wasm-ld}"
resources="$(cd "$(dirname "$0")" && pwd)"
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
cd "$source_root"
grep -E ' (tt_driver_class|cff_driver_class|psaux_module_class|pshinter_module_class|psnames_module_class|sfnt_module_class|ft_smooth_renderer_class|ft_raster1_renderer_class|autofit_module_class) ' \
    include/freetype/config/ftmodule.h >"$build/modules.h"
sed -E '/^#define (FT_CONFIG_OPTION_(ENVIRONMENT_PROPERTIES|USE_LZW|USE_ZLIB|MAC_FONTS|GUESSING_EMBEDDED_RFORK|INCREMENTAL|SVG)|TT_CONFIG_OPTION_(EMBEDDED_BITMAPS|COLOR_LAYERS|BDF))$/d' \
    include/freetype/config/ftoption.h >"$build/options.h"
echo '#define FT_CONFIG_OPTION_DISABLE_STREAM_SUPPORT' >>"$build/options.h"
for unit in src/base/{ftbase,ftinit,ftsystem,ftdebug,ftbitmap,ftglyph,ftmm,ftbbox}.c \
            src/{truetype/truetype,cff/cff,psaux/psaux,pshinter/pshinter,psnames/psnames,sfnt/sfnt,smooth/smooth,raster/raster,autofit/autofit}.c \
            "$resources/raster.c"; do
    "$compiler" --target=wasm32-wasi --sysroot="$sysroot" -Oz -mexception-handling -mllvm -wasm-enable-sjlj \
        -fno-ident -ffunction-sections -fdata-sections -Iinclude -I"$build" -DFT2_BUILD_LIBRARY \
        -DFT_CONFIG_OPTIONS_H='"options.h"' -DFT_CONFIG_MODULES_H='"modules.h"' \
        -c "$unit" -o "$build/$(basename "$(dirname "$unit")")-$(basename "$unit").o"
done
"$linker" --no-entry --strip-all --gc-sections --export-memory --max-memory=67108864 \
    -z stack-size=262144 --export=font_buffer --export=font_open --export=glyph --export=outline \
    "$build"/*.o -L"$sysroot/lib/wasm32-wasi" -lc -lsetjmp -lm -o "$destination"
node -e 'const module = new WebAssembly.Module(require("fs").readFileSync(process.argv[1]));
const imports = WebAssembly.Module.imports(module);
if (imports.length) throw new Error("Unexpected host imports: "+JSON.stringify(imports));
new WebAssembly.Instance(module);' "$destination"
chmod 644 "$destination"
