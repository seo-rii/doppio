# Headless desktop API checks

Run `node ci/headless_desktop.mjs` after preparing the pinned toolchains,
release CLI, browser build and Chromium. The driver enables
`java.awt.headless=true` on the reference JVM and Node. Chromium already
uses that property. The program checks the value in each VM before
requesting desktop facilities. The runtime defaults are unchanged.

The [comparison](../ci/headless_desktop.mjs) records 21 runs in
`build/headless-desktop-*/results.json`. The following probes use the
same compiled classes across each reference release, Node and Chromium.

- [HeadlessDesktop](../ci/library_probes/HeadlessDesktop.java) checks
  capability queries, the headless exceptions from both desktop
  factories and app event constructors, listener and handler dispatch,
  action signatures, and focus causes on an offscreen component.
- [ResolutionImages](../ci/library_probes/ResolutionImages.java) checks
  variant selection and base-image delegation using both mutable raster
  pixels and a custom image producer.
- [DesktopValues](../ci/library_probes/DesktopValues.java) exercises bean
  annotation metadata, an accessibility provider, selection snapshots,
  Synth icon delegation and print-dialog owner values.
- [OutputBins](../ci/library_probes/OutputBins.java) checks the sealed
  print attribute and canonical serialization on Java 25. Java 21 does
  not expose this class.

The support queries report false in headless mode. Calling
`Desktop.getDesktop()`, `Taskbar.getTaskbar()` or constructing an app
event raises `HeadlessException`. The event source is obtained from the
desktop factory before the event's payload is processed. No window
system, OS event service, file launcher, taskbar integration, audio
device or print queue is installed by these changes. Bean introspector
integration, Swing painting on native surfaces and non-headless peers
are outside these comparisons.

## Component focus, cutouts and Swing action policy

Run `node ci/component_policies.mjs` on the same image. This adds six
headless runs to a separate `build/component-policies-*/results.json`.
The [driver](../ci/library_probes/ComponentPolicies.java) covers the focus
causes, protected access, order of virtual eligibility checks and peerless
rejection. Swing action acceptance dispatches to the concrete action's
current enabled state.

The retained component accessor handles synchronization, region updates
and mixing notifications. Its cutout path uses a Java scan converter in
place of a native Java2D span iterator. The comparison inspects the
resulting region at pixel centers, including empty and reset cutouts,
snapshot semantics, both winding rules and a sloped edge. To inspect that
private region on the reference JDKs the driver opens the AWT package
and exports the internal region API to the test class path.

The converter flattens curves before scan conversion. Exact coverage at
curve edges, extreme coordinates, native window focus delivery and
compositing on a display remain unverified. The SDK has no direct match
for `FocusEvent.Cause.UNEXPECTED` on the legacy peer path. The adapter
maps it to the native-system cause when a peer is present.

## Swing text coordinates

Run `node ci/swing_coordinates.mjs` to compare the same class files on
the pinned JDKs, Node and Chromium. Each of the six runs in
`build/swing-coordinates-*/results.json` checks a custom offscreen editor
and controlled text delegates.

- `TextUI` converts a two-dimensional point to an integer point when
  forwarding hit tests and tooltips to an older delegate.
- `BasicTextUI` lays out the view tree in the visible editor rectangle
  and preserves fractional bounds and hit-test coordinates. It acquires
  the document read lock when the installed document is an
  `AbstractDocument`.
- `JTextComponent` forwards positions with forward bias and uses a fresh
  bias array for each reverse lookup. `MultiTextUI` calls each installed
  delegate and returns the primary result.

The [fixture](../ci/library_probes/SwingCoordinates.java) supplies its
own view, suppresses repainting and opens the basic look-and-feel package
on the reference JDKs to attach an editor directly. It checks propagation
of bad locations and empty allocations. It does not install a platform
look-and-feel, create an event queue, paint glyphs or exercise concurrent
document changes.
