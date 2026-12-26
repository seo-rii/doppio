package classes.modern_test;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.lang.classfile.Attribute;
import java.lang.classfile.ClassFile;
import java.lang.classfile.ClassModel;
import java.lang.classfile.FieldModel;
import java.lang.classfile.MethodModel;
import java.lang.classfile.attribute.SourceFileAttribute;
import java.lang.classfile.constantpool.ClassEntry;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;

/** Fixed pool slots keep each malformed input independent of the ClassFile writer. */
public final class ClassFileParserRegression {
  private static final ClassFile API = ClassFile.of();
  private static int count;
  private int major = 69, minor, owner = 2, parent = 4, implemented = 6;
  private int flags = 33, fieldFlags = 9, methodFlags = 9, fieldName = 7, fieldType = 8, methodName = 9, methodType = 10;
  private int interfaceCount = 1, fieldCount = 1, methodCount = 1, codeCount = 1, sourceCount = 1;
  private int sourceName = 12, sourceLength = 2, sourceIndex = 13, codeLength = 13, opcode = 177, ref = 3;
  private String name = "p/Probe", field = "field", fieldDescriptor = "I", method = "run", methodDescriptor = "()V";

  private static void utf(DataOutputStream out, String value) throws IOException {
    out.writeByte(1); out.writeUTF(value);
  }
  private static void cls(DataOutputStream out, int index) throws IOException {
    out.writeByte(7); out.writeShort(index);
  }
  private byte[] bytes() throws IOException {
    ByteArrayOutputStream sink = new ByteArrayOutputStream();
    DataOutputStream out = new DataOutputStream(sink);
    out.writeInt(0xcafebabe); out.writeShort(minor); out.writeShort(major); out.writeShort(16);
    utf(out,name); cls(out,1); utf(out,"java/lang/Object"); cls(out,3);
    utf(out,"java/io/Serializable"); cls(out,5);
    utf(out,field); utf(out,fieldDescriptor); utf(out,method); utf(out,methodDescriptor);
    utf(out,"Code"); utf(out,"SourceFile"); utf(out,"Probe.java"); utf(out,"Unknown");
    cls(out,ref); // Unused class, with its own reference.
    out.writeShort(flags); out.writeShort(owner); out.writeShort(parent); out.writeShort(interfaceCount);
    for (int i=0;i<interfaceCount;i++) out.writeShort(implemented);
    out.writeShort(fieldCount);
    for (int i=0;i<fieldCount;i++) {
      out.writeShort(fieldFlags); out.writeShort(fieldName); out.writeShort(fieldType); out.writeShort(0);
    }
    out.writeShort(methodCount);
    for (int i=0;i<methodCount;i++) {
      out.writeShort(methodFlags); out.writeShort(methodName); out.writeShort(methodType); out.writeShort(codeCount);
      for (int j=0;j<codeCount;j++) {
        out.writeShort(11); out.writeInt(codeLength);
        out.writeShort(0); out.writeShort(0); out.writeInt(1); out.writeByte(opcode);
        out.writeShort(0); out.writeShort(0);
        if (codeLength==14) out.writeByte(42);
      }
    }
    out.writeShort(sourceCount);
    for (int i=0;i<sourceCount;i++) {
      out.writeShort(sourceName); out.writeInt(sourceLength);
      if (sourceLength>0) out.writeByte(sourceIndex >>> 8);
      if (sourceLength>1) out.writeByte(sourceIndex);
      if (sourceLength>2) out.writeByte(42);
    }
    return sink.toByteArray();
  }

  // Do not share a partially inflated model across the three observations.
  private static String read(byte[] bytes) {
    String stage = "parse";
    try {
      ClassModel m = API.parse(bytes);
      stage = "header";
      m.majorVersion(); m.minorVersion(); m.flags().flagsMask();
      stage = "this"; m.thisClass().asInternalName();
      stage = "super"; if (m.superclass().isPresent()) m.superclass().get().asInternalName();
      stage = "interfaces"; for (ClassEntry i : m.interfaces()) i.asInternalName();
      stage = "fields";
      for (FieldModel f : m.fields()) {
        stage = "fieldName"; f.fieldName().stringValue();
        stage = "fieldType"; f.fieldType().stringValue();
        stage = "fieldSymbol"; f.fieldTypeSymbol();
      }
      stage = "methods";
      for (MethodModel method : m.methods()) {
        stage = "methodName"; method.methodName().stringValue();
        stage = "methodType"; method.methodType().stringValue();
        stage = "methodSymbol"; method.methodTypeSymbol();
        stage = "methodAttributes"; method.attributes();
        stage = "code"; if (method.code().isPresent()) method.code().get().elementList();
      }
      stage = "attributes";
      for (Attribute<?> a : m.attributes()) {
        stage = "attributeName"; a.attributeName().stringValue();
        stage = "source";
        if (a instanceof SourceFileAttribute) ((SourceFileAttribute)a).sourceFile().stringValue();
      }
      stage = "unusedEntry"; ClassEntry e = m.constantPool().entryByIndex(15, ClassEntry.class);
      stage = "unusedName"; e.name().stringValue();
      return "ok";
    } catch (RuntimeException error) { return stage + "-" + error.getClass().getName(); }
  }
  private static String verify(String id, byte[] bytes, boolean model) {
    try {
      ClassModel parsed = null;
      if (model) {
        try { parsed = API.parse(bytes); }
        catch (RuntimeException e) { return "parse-" + e.getClass().getName(); }
      }
      List<VerifyError> errors = model ? API.verify(parsed) : API.verify(bytes);
      int index = 0;
      for (VerifyError error : errors) {
        if (error.getClass()!=VerifyError.class) throw new AssertionError(error);
        String message = error.getMessage();
        String payload = message == null ? "null" : Base64.getEncoder().encodeToString(message.getBytes(StandardCharsets.UTF_8));
        System.out.println("PARSER_MESSAGE|"+id+"|"+(model ? "model" : "bytes")+"|"+index+"|"+payload);
        index++;
      }
      return "errors-"+index;
    } catch (RuntimeException error) { return "throw-" + error.getClass().getName(); }
  }
  private static void emit(String id, byte[] bytes) {
    byte[] original = bytes.clone();
    System.out.println("PARSER_BYTES|"+id+"|"+Base64.getEncoder().encodeToString(original));
    String stage = read(bytes), raw = verify(id,bytes,false), model = verify(id,bytes,true);
    if (!Arrays.equals(original, bytes)) throw new AssertionError("Input mutated: "+id);
    System.out.println("CF_PARSER|"+id+"|"+stage+"|"+raw+"|"+model);
    count++;
  }
  private void check(String id) throws IOException { emit(id,bytes()); }
  public static void main(String[] args) throws IOException {
    ClassFileParserRegression p = new ClassFileParserRegression();
    p.check("valid");
    for(int major : new int[]{0,44,45,49,50,69,70,65535}) {
      p.major = major; p.check("major-"+major);
    }
    p.major = 69;
    for(int minor : new int[]{1,3,65534,65535}) {
      p.minor = minor; p.check("minor-"+minor);
    }
    p.minor = 0;
    byte[] original = p.bytes();
    for(int length : new int[]{0,3,7,9,10,12,14,original.length-34,original.length-11,original.length-1,original.length+1}) {
      emit("size-"+length,Arrays.copyOf(original,length));
    }
    for(int offset : new int[]{0,9,10,13}) {
      byte[] changed = original.clone(); changed[offset] = offset==13 ? (byte)0xff : 0;
      emit("invalid-byte-"+offset,changed);
    }
    for (int i : new int[]{0,2,16}) {
      p.ref=i; p.check("unused-ref-"+i); p.ref=3;
      p.fieldName=i; p.check("field-index-"+i); p.fieldName=7;
      p.fieldType=i; p.check("field-type-index-"+i); p.fieldType=8;
      p.methodName=i; p.check("method-index-"+i); p.methodName=9;
      p.methodType=i; p.check("method-type-index-"+i); p.methodType=10;
      p.sourceName=i; p.check("attribute-index-"+i); p.sourceName=12;
      p.sourceIndex=i; p.check("source-index-"+i); p.sourceIndex=13;
    }
    for (int i : new int[]{0,1,16}) {
      p.owner=i; p.check("owner-"+i); p.owner=2;
      p.parent=i; p.check("parent-"+i); p.parent=4;
      p.implemented=i; p.check("interface-"+i); p.implemented=6;
    }
    String[] names = {"","a/b","a.b","a;b","a[b","<init>","<clinit>","<x>","a>","a<","a:b","a b"};
    String[] labels = {"empty","slash","dot","semicolon","bracket","init","clinit","angle","right-angle","left-angle","colon","space"};
    for (int i=0;i<names.length;i++) {
      p.name=names[i]; p.check("class-name-"+labels[i]); p.name="p/Probe";
      p.field=names[i]; p.check("field-name-"+labels[i]); p.field="field";
      p.method=names[i]; p.check("method-name-"+labels[i]); p.method="run";
    }
    String[] descriptors = {"","V","Q","J","[V","Lx.y;","()V","(I)V","()I"};
    String[] cases = {"empty","void","bad-tag","long","array-void","dot","no-args","int-arg","int-return"};
    for (int i=0;i<descriptors.length;i++) {
      p.fieldDescriptor=descriptors[i]; p.check("field-descriptor-"+cases[i]); p.fieldDescriptor="I";
      p.methodDescriptor=descriptors[i]; p.check("method-descriptor-"+cases[i]); p.methodDescriptor="()V";
    }
    p.interfaceCount=2; p.check("duplicate-interface"); p.interfaceCount=1;
    p.fieldCount=2; p.check("duplicate-field"); p.fieldCount=1;
    p.methodCount=2; p.check("duplicate-method"); p.methodCount=1;
    p.sourceCount=2; p.check("duplicate-source");
    p.sourceName=14; p.check("duplicate-unknown"); p.sourceName=12; p.sourceCount=1;
    p.codeCount=2; p.check("duplicate-code"); p.codeCount=0; p.check("missing-code"); p.codeCount=1;
    p.codeLength=14; p.check("code-trailing"); p.codeLength=13;
    for(int length : new int[]{0,1,3}) { p.sourceLength=length; p.check("source-length-"+length); }
    p.sourceLength=2;
    p.opcode=172; p.check("underflow");
    p.field="a.b"; p.check("field-and-underflow");
    p.method="a.b"; p.check("two-names-and-underflow");
    p.fieldCount=2; p.methodCount=2; p.interfaceCount=2; p.sourceCount=2;
    p.check("duplicates-names-and-underflow");
    System.out.println("CLASSFILE_PARSER_OK|cases="+count);
  }
}
