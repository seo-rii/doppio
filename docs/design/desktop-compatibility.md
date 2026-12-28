# Desktop compatibility on the modern runtime

The Java 21 and 25 guests share the SDK's AWT and Swing implementation. `src/DesktopOverlays.ts` adds or redirects methods when the bootstrap loader defines an SDK class. Java helpers under `classes/modern_classlib` implement the operations that need access to existing models, geometry, peers and text views. Both release settings use the same class definitions except for the public no-argument `BasicSliderUI` constructor, which is present only on 21.

## Coverage

* Bulk list and combo model updates retain the original backing collections and send interval events. List and slider accessibility uses the existing models and selection, value and renderer APIs. Input verification preserves the legacy source check before consulting the target.
* Geometry trims the coordinate arrays and finds Bézier extrema. Rendering hints retain the SDK key identity. Numeric shaping adds Sinhala and Myanmar Tai Laing to the range enumeration. The data transfer overlay preserves the final modifiers on HTML flavors.
* Font creation reads individual OpenType faces and collections using the SDK TrueType reader. The stream overload makes a temporary random-access copy for lazy font tables. It leaves the caller's stream open and registers successful copies for deletion on exit. The test constructs its own two-face collection and checks names, glyphs and malformed inputs.
* Swing text uses fractional font bounds for widths, tab stops and caret hit testing. The plain, wrapped and password views dispatch through protected text methods, preserving integer overrides in pre-9 subclasses. Basic graphics utilities and Synth icon operations use the supplied graphics, metrics and context.
* The headless toolkit and graphics environment support model initialization without opening a display. Shell folder queries, popup selection, color panel visibility, look-and-feel creation, drag peers and robot capture route to the corresponding SDK operations. Capture uses the device transform to produce logical and physical image variants on scaled displays.

## Verification

After building the release CLI and browser runtime, run `node --test ci/desktop_overlay_test.cjs` to check immutable inputs, the generated desktop classes, release selection and bytecode type checking. Run `node ci/desktop_compatibility.mjs` with the pinned JDKs and Chromium provisioned. It compares five probes under each JDK with Node and Chromium for the matching release, including an offscreen recorder with fractional metrics that makes each drawing operation observable.

## Limits

The comparison uses headless mode. It checks headless failures for display-bound operations and exercises model changes, logical painting and file queries. Interactive dialogs, native drag sessions, live screen capture and operating-system icon rendering require a host display, device peers and suitable permissions. Their end-to-end behavior is unverified. The retained shell provider and guest filesystem determine which links and special folders can be resolved.

Created fonts support table and glyph queries independently of the host font manager. Platform font discovery, rasterization, complex shaping and look-and-feel controls that initialize the X11 font manager still depend on the host graphics provider and font configuration. In headless mode the default color chooser panels defer construction of their text fields and spinners until installation. The tests check all five panels, their names and transparency notifications, a custom panel and headless dialog behavior. Installing the panels in a full chooser still requires a working font metrics provider. The guest lacks the native fontconfig and FreeType calls used by the SDK's X11 provider. They do not compare pixels or printer-specific text layout.
