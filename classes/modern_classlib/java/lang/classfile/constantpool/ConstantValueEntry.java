package java.lang.classfile.constantpool;

import java.lang.constant.ConstantDesc;
public sealed interface ConstantValueEntry extends LoadableConstantEntry permits
    DoubleEntry, FloatEntry, IntegerEntry, LongEntry, StringEntry { ConstantDesc constantValue(); }
