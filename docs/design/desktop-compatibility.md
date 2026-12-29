# Desktop compatibility on the modern runtime

The Java 21 and 25 guests share the SDK's AWT and Swing implementation. `src/DesktopOverlays.ts` adds or redirects methods when the bootstrap loader defines an SDK class. Java helpers under `classes/modern_classlib` implement the operations that need access to existing models, geometry, peers and text views. Both release settings use the same class definitions except for the public no-argument `BasicSliderUI` constructor, which is present only on 21.

## Coverage

* Bulk list and combo model updates retain the original backing collections and send interval events. List and slider accessibility uses the existing models and selection, value and renderer APIs. Input verification preserves the legacy source check before consulting the target.
* Geometry trims the coordinate arrays and finds Bézier extrema. Rendering hints retain the SDK key identity. Numeric shaping adds Sinhala and Myanmar Tai Laing to the range enumeration. The data transfer overlay preserves the final modifiers on HTML flavors.
* Font creation reads individual OpenType faces and collections using the SDK TrueType reader. The stream overload makes a temporary random-access copy for lazy font tables. It leaves the caller's stream open and registers successful copies for deletion on exit. The test constructs its own two-face collection and checks names, glyphs and malformed inputs.
* Swing text uses fractional font bounds for widths, tab stops and caret hit testing. The plain, wrapped and password views dispatch through protected text methods, preserving integer overrides in pre-9 subclasses. Basic graphics utilities and Synth icon operations use the supplied graphics, metrics and context.
* The headless toolkit and graphics environment support model initialization without opening a display. Shell folder queries, popup selection, color panel visibility, look-and-feel creation, drag peers and robot capture route to the corresponding SDK operations. Capture uses the device transform to produce logical and physical image variants on scaled displays.

## Headless fonts

The CLI and browser default to headless mode. Explicit JVM properties such as `-Djava.awt.headless=false` still take precedence. In headless mode, the font manager maps Dialog and SansSerif to DejaVu Sans, Serif to DejaVu Serif, and DialogInput and Monospaced to DejaVu Sans Mono. It also accepts user-created and registered TrueType faces. The six unmodified regular and bold [DejaVu files](../../classes/fonts/) ship in `doppio.jar` with their [copyright and license](../../classes/fonts/LICENSE.txt) and [authors](../../classes/fonts/AUTHORS.txt). Each guest reads the font it needs into a temporary file for the SDK's random-access table reader. There is no host font directory or X11 dependency for these operations.

The headless strike reads font units, horizontal advances, typographic metrics and TrueType outlines from the selected face. It handles simple and compound contours, tracks the device and font transforms separately, and keeps fractional advances when the rendering context requests them. The layout engine uses the SDK's script runs, maps code points to glyphs and records their UTF-16 indices. It supports canonical composition, right-to-left runs, common Arabic joining substitutions, ligatures and horizontal kerning from the font tables.

For integer grid fitting, the guest reads standard OpenType `hdmx` horizontal device metrics. The six bundled faces each have a separate table containing every glyph advance at 2 through 96 pixels per em. These companion files were generated from the unmodified fonts using FreeType 2.14.2 with `FT_LOAD_TARGET_MONO`. To refresh them, run `python3 tasks/generate_font_device_metrics.py` with FreeType installed. Ordinary builds and guest runtimes use the checked-in tables. For user-supplied TrueType programs, the guest reads any embedded `hdmx` records. Fractional metrics, absent records and nonuniform transforms use the design advances.

## Rendering into images

`BufferedImage.createGraphics()` and the headless graphics environment use the same CPU renderer in both runtimes. It converts shaped glyph outlines and paths to clipped spans, applies transformations and measures text with the active rendering context. Anti-aliased rendering samples a four-by-four grid per pixel. Image draws read the source raster, and self-copies take a snapshot to preserve overlapping pixels. Compositing uses premultiplied color channels and the selected alpha rule.

## Verification

After building the release CLI and browser runtime, run `node --test ci/desktop_overlay_test.cjs` to check immutable inputs, the generated desktop classes, release selection and bytecode type checking. Run `node ci/desktop_compatibility.mjs` with the pinned JDKs and Chromium provisioned. It compares five probes under each JDK with Node and Chromium for the matching release, including the full five-panel color chooser, a generated font collection with known triangular glyphs, checks of glyph coverage, clipping, alpha blending and Swing label painting in an actual image, and an offscreen recorder with fractional metrics that makes each drawing operation observable.

## Limits

The comparison uses headless mode. It checks headless failures for display-bound operations and exercises model changes, logical painting and file queries. Interactive dialogs, native drag sessions, live screen capture and operating-system icon rendering require a host display, device peers and suitable permissions. Their end-to-end behavior is unverified. The retained shell provider and guest filesystem determine which links and special folders can be resolved.

The bundled provider has a fixed font selection. It does not discover installed system fonts or supply platform glyph pointers. Runtime interpretation of font hint instructions, CFF outlines, Type 1 fonts, variable axes, color glyphs and complete OpenType positioning and substitutions are outside the implemented subset. Integer advances may differ from a native hinted rasterizer. The probes compare exact metrics and outline geometry on a controlled face and public layout behavior on logical fonts. The image probes check interior and exterior pixels and the presence of partially covered edges. Glyph hinting, subpixel LCD output, stroke normalization and printer-specific layout can differ. Bicubic image interpolation currently uses bilinear sampling. The renderer has no platform acceleration.
