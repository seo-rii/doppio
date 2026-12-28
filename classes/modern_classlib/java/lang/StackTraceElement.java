package java.lang;

import java.util.Objects;

public final class StackTraceElement implements java.io.Serializable {
  private static final long serialVersionUID = 6992337162326171013L;
  private final String classLoaderName, moduleName, moduleVersion, declaringClass, methodName, fileName;
  private final int lineNumber;

  public StackTraceElement(String owner, String method, String file, int line) {
    this(null,null,null,owner,method,file,line);
  }

  public StackTraceElement(String loader, String module, String version, String owner,
                           String method, String file, int line) {
    classLoaderName = loader;
    moduleName = module;
    moduleVersion = version;
    declaringClass = Objects.requireNonNull(owner,"Declaring class is null");
    methodName = Objects.requireNonNull(method,"Method name is null");
    fileName = file;
    lineNumber = line;
  }

  public String getClassLoaderName() { return classLoaderName; }
  public String getModuleName() { return moduleName; }
  public String getModuleVersion() { return moduleVersion; }
  public String getClassName() { return declaringClass; }
  public String getMethodName() { return methodName; }
  public String getFileName() { return fileName; }
  public int getLineNumber() { return lineNumber; }
  public boolean isNativeMethod() { return lineNumber == -2; }

  public String toString() {
    String prefix = "";
    if (classLoaderName != null && !classLoaderName.isEmpty()) prefix = classLoaderName + "/";
    if (moduleName != null && !moduleName.isEmpty()) {
      prefix += moduleName;
      if (moduleVersion != null && !moduleVersion.isEmpty()) prefix += "@" + moduleVersion;
    }
    String location = isNativeMethod() ? "Native Method" :
        fileName == null ? "Unknown Source" : lineNumber < 0 ? fileName : fileName + ":" + lineNumber;
    return (prefix.isEmpty() ? "" : prefix + "/") + declaringClass + "." + methodName + "(" + location + ")";
  }

  public boolean equals(Object obj) {
    if (!(obj instanceof StackTraceElement)) return false;
    StackTraceElement e = (StackTraceElement)obj;
    return lineNumber == e.lineNumber && declaringClass.equals(e.declaringClass) &&
        methodName.equals(e.methodName) && Objects.equals(fileName,e.fileName) &&
        Objects.equals(classLoaderName,e.classLoaderName) && Objects.equals(moduleName,e.moduleName) &&
        Objects.equals(moduleVersion,e.moduleVersion);
  }

  public int hashCode() {
    int h = 31 * declaringClass.hashCode() + methodName.hashCode();
    h = 31 * h + Objects.hashCode(classLoaderName);
    h = 31 * h + Objects.hashCode(moduleName);
    h = 31 * h + Objects.hashCode(moduleVersion);
    return 31 * (31 * h + Objects.hashCode(fileName)) + lineNumber;
  }
}
