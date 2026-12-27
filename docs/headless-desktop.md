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
