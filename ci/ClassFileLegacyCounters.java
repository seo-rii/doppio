package classes.modern_test;

import java.lang.classfile.*;
import java.lang.classfile.attribute.CodeAttribute;
import java.lang.classfile.attribute.StackMapFrameInfo;
import java.lang.classfile.attribute.StackMapFrameInfo.SimpleVerificationTypeInfo;
import java.lang.classfile.attribute.StackMapTableAttribute;
import java.lang.classfile.instruction.DiscontinuedInstruction.JsrInstruction;
import java.lang.classfile.instruction.DiscontinuedInstruction.RetInstruction;
import java.lang.constant.ClassDesc;
import java.lang.constant.MethodTypeDesc;
import java.util.List;
import java.util.function.Consumer;
import static classes.modern_test.ClassFileSupport.*;

/** Inspect the writer's own arrays. Some methods are intentionally invalid and never defined. */
public final class ClassFileLegacyCounters {
  private static void counters(String name, int major, boolean drop, int flags, String descriptor,
      Consumer<CodeBuilder> body) {
    ClassFile api = drop ? ClassFile.of(ClassFile.StackMapsOption.DROP_STACK_MAPS) : ClassFile.of();
    byte[] bytes = api.build(ClassDesc.of("classes.modern_test.CounterTarget"), b ->
        b.withFlags(33).withVersion(major, 0).withMethodBody("value", MethodTypeDesc.ofDescriptor(descriptor), flags, body));
    ClassModel model = api.parse(bytes);
    CodeAttribute code = (CodeAttribute) model.methods().get(0).code().get();
    check(model.majorVersion() == major && model.minorVersion() == 0);
    check(code.findAttribute(Attributes.stackMapTable()).isPresent() == name.equals("frame"));
    artifact(name, name, bytes);
    emit(name, new StringBuilder().append(code.maxStack()).append('/').append(code.maxLocals())
        .append('/').append(code.codeLength()).toString());
  }

  private static void legacy(String name, Consumer<CodeBuilder> body) {
    counters(name, 49, false, 9, "()V", body);
  }

  private static void skipped(CodeBuilder b) {
    Label exit = b.newLabel();
    b.goto_(exit).dconst_0().dstore(300).iinc(900, 1).labelBinding(exit).return_();
  }

  private static void subroutine(CodeBuilder b) {
    Label sub = b.newLabel();
    b.with(JsrInstruction.of(sub)).return_().lconst_0().lstore(900);
    b.labelBinding(sub).astore(256).with(RetInstruction.of(256)).with(RetInstruction.of(999));
  }

  public static void main(String[] args) {
    legacy("after-return", b -> b.return_().iload(300).pop().return_());
    legacy("after-throw", b -> b.aconst_null().athrow().dconst_0().dstore(300).return_());
    legacy("after-goto", ClassFileLegacyCounters::skipped);
    legacy("after-ret", b -> b.with(RetInstruction.of(4)).iinc(300, 1).return_());
    legacy("dead-jsr", b -> {
      Label sub = b.newLabel();
      b.return_().with(JsrInstruction.of(sub)).return_().labelBinding(sub).astore(300).with(RetInstruction.of(300));
    });
    legacy("ret-only", b -> b.with(RetInstruction.of(65000)));
    legacy("subroutine", ClassFileLegacyCounters::subroutine);
    counters("fallback", 50, false, 9, "()V", ClassFileLegacyCounters::subroutine);
    counters("drop", 50, true, 9, "()V", ClassFileLegacyCounters::skipped);
    counters("parameters", 49, false, 1, "(JD)V", b -> {
      check(b.allocateLocal(TypeKind.LONG) == 5);
      b.return_().lload(600).pop2().return_();
    });
    legacy("handler", b -> {
      b.return_();
      Label start = b.newBoundLabel();
      b.nop().return_();
      Label handler = b.newBoundLabel();
      b.astore(300).return_().exceptionCatchAll(start, handler, handler);
    });
    legacy("frame", b -> {
      b.return_();
      Label target = b.newBoundLabel();
      b.dstore(300).return_().with(StackMapTableAttribute.of(List.of(StackMapFrameInfo.of(target,
          List.of(), List.of(SimpleVerificationTypeInfo.DOUBLE)))));
    });
    legacy("live-increment", b -> b.iinc(300, 1).return_());
    legacy("live-wide", b -> b.dconst_0().dstore(65533).return_());
    legacy("live-load", b -> b.iload(65534).pop().return_());
    legacy("dead-overflow", b -> b.return_().dconst_0().dstore(65535).with(RetInstruction.of(65535)));
    legacy("live-overflow", b -> b.dconst_0().dstore(65535).return_());
    legacy("max-before-truncation", b -> b.dconst_0().dstore(65534).iload(500).pop().return_());
    legacy("live-increment-overflow", b -> b.iinc(65535, -1).return_());
    legacy("live-ret-overflow", b -> b.with(RetInstruction.of(65535)));
    legacy("stack-overflow", b -> {
      // A peak of 256 slots corrected by 255 different reachable RETs produces 65536.
      for (int i = 0; i < 128; i++) b.lconst_0();
      for (int i = 0; i < 128; i++) b.pop2();
      Label[] subs = new Label[255];
      for (int i = 0; i < subs.length; i++) b.with(JsrInstruction.of(subs[i] = b.newLabel()));
      b.return_();
      for (Label sub : subs) b.labelBinding(sub).astore(1).with(RetInstruction.of(1));
    });
    legacy("merge", b -> {
      Label early = b.newLabel(), end = b.newLabel();
      b.iconst_1().ifeq(early).goto_(end).labelBinding(early).nop().labelBinding(end).iconst_0().pop().with(RetInstruction.of(5));
    });
  }
}
