package java.lang.classfile.constantpool;

import java.lang.constant.ConstantDesc;
public sealed interface AnnotationConstantValueEntry extends PoolEntry permits
    DoubleEntry, FloatEntry, IntegerEntry, LongEntry, Utf8Entry { ConstantDesc constantValue(); }
