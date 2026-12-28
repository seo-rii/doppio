import com.sun.source.util.JavacTask;
import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.TreeSet;
import java.util.stream.Collectors;
import javax.lang.model.element.*;
import javax.lang.model.type.*;
import javax.lang.model.util.Elements;
import javax.lang.model.util.Types;
import javax.tools.ToolProvider;

/**
 * Binary names and erased JVM descriptors for the views in JavaSeApiCensus.
 * Erase the declaration, not its specialization on a subclass. For example
 * a getter inherited from Base<String> may have return descriptor Object.
 */
public final class JavaSeBinaryNames {
  private final Elements elements;
  private final Types types;
  private final BufferedWriter output;

  private JavaSeBinaryNames(JavacTask task, BufferedWriter output) {
    this.elements = task.getElements();
    this.types = task.getTypes();
    this.output = output;
  }

  private String binary(TypeElement type) {
    return elements.getBinaryName(type).toString().replace('.', '/');
  }

  private String descriptor(TypeMirror source) {
    TypeMirror type = types.erasure(source);
    return switch (type.getKind()) {
      case VOID -> "V";
      case BOOLEAN -> "Z";
      case BYTE -> "B";
      case CHAR -> "C";
      case SHORT -> "S";
      case INT -> "I";
      case LONG -> "J";
      case FLOAT -> "F";
      case DOUBLE -> "D";
      case ARRAY -> "[" + descriptor(((ArrayType)type).getComponentType());
      case DECLARED -> "L" + binary((TypeElement)((DeclaredType)type).asElement()) + ";";
      default -> throw new IllegalArgumentException("Unexpected erasure " + type);
    };
  }

  private String method(ExecutableElement method) {
    StringBuilder result = new StringBuilder("(");
    TypeElement owner = (TypeElement)method.getEnclosingElement();
    if (method.getKind() == ElementKind.CONSTRUCTOR && owner.getNestingKind() == NestingKind.MEMBER
        && !owner.getModifiers().contains(Modifier.STATIC)) {
      result.append(descriptor(owner.getEnclosingElement().asType()));
    }
    for (var parameter : method.getParameters()) result.append(descriptor(parameter.asType()));
    return result.append(')').append(descriptor(method.getReturnType())).toString();
  }

  private void row(String... fields) throws IOException {
    output.write(String.join("\t", fields));
    output.write('\n');
  }

  private void visit(String module, String name) throws IOException {
    TypeElement type = elements.getTypeElement(elements.getModuleElement(module), name);
    if (type == null) throw new IllegalArgumentException("Cannot resolve " + module + "/" + name);
    String binary = binary(type);
    row("TYPE:" + module + ":" + name, binary, "-", "-");
    for (Element member : elements.getAllMembers(type)) {
      if (!(member.getModifiers().contains(Modifier.PUBLIC)
          || member.getModifiers().contains(Modifier.PROTECTED))) continue;
      if (member instanceof TypeElement) continue;
      TypeElement owner = (TypeElement)member.getEnclosingElement();
      String args = "", desc;
      if (member instanceof ExecutableElement executable) {
        desc = method(executable);
        args = executable.getParameters().stream().map(p -> types.erasure(p.asType()).toString())
            .collect(Collectors.joining(","));
      } else {
        desc = descriptor(member.asType());
      }
      String key = "MEMBER:" + module + ":" + name + ":" + member.getKind()
          + ":" + member.getSimpleName() + "(" + args + "):" + owner;
      row(key, binary, binary(owner), desc);
    }
  }

  // Materialize the pinned runtime hierarchy independently from javac's
  // source views. Do not initialize classes or run third-party providers.
  private final TreeSet<String> written = new TreeSet<>();
  private void copyClass(Path root, Class<?> type) throws IOException {
    if (type == null || !written.add(type.getName())) return;
    String resource = type.getName().replace('.', '/') + ".class";
    try (var in = type.getResourceAsStream("/" + resource)) {
      Path file = root.resolve(resource);
      Files.createDirectories(file.getParent());
      Files.copy(in, file);
    }
    copyClass(root, type.getSuperclass());
    for (Class<?> itf : type.getInterfaces()) copyClass(root, itf);
  }

  public static void main(String[] args) throws Exception {
    var modules = new TreeSet<String>();
    var names = new TreeSet<String>();
    try (var input = Files.newBufferedReader(Path.of(args[0]), StandardCharsets.UTF_8)) {
      String line;
      while ((line = input.readLine()) != null) {
        if (line.startsWith("type\t")) {
          String[] fields = line.split("\t", 4);
          names.add(fields[1] + "/" + fields[2]);
        } else if (line.startsWith("module\t")) {
          modules.add(line.split("\t", 3)[1]);
        }
      }
    }
    var compiler = ToolProvider.getSystemJavaCompiler();
    try (var files = compiler.getStandardFileManager(null, null, StandardCharsets.UTF_8);
         var output = Files.newBufferedWriter(Path.of(args[1]), StandardCharsets.UTF_8)) {
      JavacTask task = (JavacTask)compiler.getTask(null, files, null,
          List.of("-proc:none", "--add-modules", String.join(",", modules)), null, List.of());
      var resolver = new JavaSeBinaryNames(task, output);
      for (String pair : names) {
        int index = pair.indexOf('/');
        String module = pair.substring(0, index), name = pair.substring(index + 1);
        resolver.visit(module, name);
        if (args.length == 3) {
          String binary = resolver.binary(resolver.elements.getTypeElement(
              resolver.elements.getModuleElement(module), name)).replace('/', '.');
          resolver.copyClass(Path.of(args[2]), Class.forName(binary, false, ClassLoader.getSystemClassLoader()));
        }
      }
    }
  }
}
