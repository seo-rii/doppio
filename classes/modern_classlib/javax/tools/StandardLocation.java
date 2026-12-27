package javax.tools;

import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

public enum StandardLocation implements JavaFileManager.Location {
  CLASS_OUTPUT, SOURCE_OUTPUT, CLASS_PATH, SOURCE_PATH, ANNOTATION_PROCESSOR_PATH,
  ANNOTATION_PROCESSOR_MODULE_PATH, PLATFORM_CLASS_PATH, NATIVE_HEADER_OUTPUT,
  MODULE_SOURCE_PATH, UPGRADE_MODULE_PATH, SYSTEM_MODULES, MODULE_PATH, PATCH_MODULE_PATH;

  private static final ConcurrentHashMap<String, JavaFileManager.Location> LOCATIONS = new ConcurrentHashMap<>();
  static {
    for (StandardLocation location : values()) LOCATIONS.put(location.name(), location);
  }

  public static JavaFileManager.Location locationFor(String name) {
    Objects.requireNonNull(name);
    JavaFileManager.Location existing = LOCATIONS.get(name);
    if (existing != null) return existing;
    JavaFileManager.Location custom = new JavaFileManager.Location() {
      @Override public String getName() { return name; }
      @Override public boolean isOutputLocation() { return name.endsWith("_OUTPUT"); }
    };
    JavaFileManager.Location prior = LOCATIONS.putIfAbsent(name, custom);
    return prior == null ? custom : prior;
  }

  @Override public String getName() { return name(); }

  @Override public boolean isOutputLocation() {
    return this == CLASS_OUTPUT || this == SOURCE_OUTPUT || this == NATIVE_HEADER_OUTPUT;
  }

  @Override public boolean isModuleOrientedLocation() {
    return this == ANNOTATION_PROCESSOR_MODULE_PATH || this == MODULE_SOURCE_PATH
        || this == UPGRADE_MODULE_PATH || this == SYSTEM_MODULES
        || this == MODULE_PATH || this == PATCH_MODULE_PATH;
  }
}
