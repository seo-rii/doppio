package java.lang.foreign;

import java.nio.ByteOrder;
import java.util.Objects;

public interface ValueLayout extends MemoryLayout {
  ByteOrder order();
  Class<?> carrier();
  default java.lang.invoke.VarHandle varHandle() { return MemoryLayout.super.varHandle(); }
  ValueLayout withOrder(ByteOrder order);
  ValueLayout withByteAlignment(long alignment);
  ValueLayout withName(String name);
  ValueLayout withoutName();

  AddressLayout ADDRESS = new DoppioAddress(ByteOrder.nativeOrder(), Long.BYTES, null, null);
  AddressLayout ADDRESS_UNALIGNED = ADDRESS.withByteAlignment(1);
  OfByte JAVA_BYTE = new DoppioValue.ByteValue(ByteOrder.nativeOrder(), 1, null);
  OfBoolean JAVA_BOOLEAN = new DoppioValue.BooleanValue(ByteOrder.nativeOrder(), 1, null);
  OfChar JAVA_CHAR = new DoppioValue.CharValue(ByteOrder.nativeOrder(), 2, null);
  OfChar JAVA_CHAR_UNALIGNED = JAVA_CHAR.withByteAlignment(1);
  OfShort JAVA_SHORT = new DoppioValue.ShortValue(ByteOrder.nativeOrder(), 2, null);
  OfShort JAVA_SHORT_UNALIGNED = JAVA_SHORT.withByteAlignment(1);
  OfInt JAVA_INT = new DoppioValue.IntValue(ByteOrder.nativeOrder(), 4, null);
  OfInt JAVA_INT_UNALIGNED = JAVA_INT.withByteAlignment(1);
  OfFloat JAVA_FLOAT = new DoppioValue.FloatValue(ByteOrder.nativeOrder(), 4, null);
  OfFloat JAVA_FLOAT_UNALIGNED = JAVA_FLOAT.withByteAlignment(1);
  OfLong JAVA_LONG = new DoppioValue.LongValue(ByteOrder.nativeOrder(), 8, null);
  OfLong JAVA_LONG_UNALIGNED = JAVA_LONG.withByteAlignment(1);
  OfDouble JAVA_DOUBLE = new DoppioValue.DoubleValue(ByteOrder.nativeOrder(), 8, null);
  OfDouble JAVA_DOUBLE_UNALIGNED = JAVA_DOUBLE.withByteAlignment(1);

  interface OfByte extends ValueLayout {
    OfByte withOrder(ByteOrder order);
    OfByte withByteAlignment(long alignment);
    OfByte withName(String name);
    OfByte withoutName();
  }
  interface OfBoolean extends ValueLayout {
    OfBoolean withOrder(ByteOrder order);
    OfBoolean withByteAlignment(long alignment);
    OfBoolean withName(String name);
    OfBoolean withoutName();
  }
  interface OfChar extends ValueLayout {
    OfChar withOrder(ByteOrder order);
    OfChar withByteAlignment(long alignment);
    OfChar withName(String name);
    OfChar withoutName();
  }
  interface OfShort extends ValueLayout {
    OfShort withOrder(ByteOrder order);
    OfShort withByteAlignment(long alignment);
    OfShort withName(String name);
    OfShort withoutName();
  }
  interface OfInt extends ValueLayout {
    OfInt withOrder(ByteOrder order);
    OfInt withByteAlignment(long alignment);
    OfInt withName(String name);
    OfInt withoutName();
  }
  interface OfFloat extends ValueLayout {
    OfFloat withOrder(ByteOrder order);
    OfFloat withByteAlignment(long alignment);
    OfFloat withName(String name);
    OfFloat withoutName();
  }
  interface OfLong extends ValueLayout {
    OfLong withOrder(ByteOrder order);
    OfLong withByteAlignment(long alignment);
    OfLong withName(String name);
    OfLong withoutName();
  }
  interface OfDouble extends ValueLayout {
    OfDouble withOrder(ByteOrder order);
    OfDouble withByteAlignment(long alignment);
    OfDouble withName(String name);
    OfDouble withoutName();
  }
}

abstract class DoppioValue extends DoppioLayout implements ValueLayout {
  final ByteOrder order;
  private final Class<?> carrier;
  DoppioValue(Class<?> type, int width, ByteOrder order, long alignment, String name) {
    super(width, alignment, name);
    carrier = type;
    this.order = Objects.requireNonNull(order);
  }
  public final Class<?> carrier() { return carrier; }
  public final ByteOrder order() { return order; }
  public final int hashCode() { return Objects.hash(carrier, order, alignment, label); }
  public final boolean equals(Object other) {
    if (!(other instanceof DoppioValue)) return false;
    DoppioValue that = (DoppioValue) other;
    return carrier == that.carrier && order == that.order && alignment == that.alignment
        && Objects.equals(label, that.label);
  }

  static final class ByteValue extends DoppioValue implements OfByte {
    ByteValue(ByteOrder o, long a, String s) { super(byte.class, 1, o, a, s); }
    public OfByte withOrder(ByteOrder o) { return new ByteValue(o, alignment, label); }
    public OfByte withByteAlignment(long n) { return new ByteValue(order, n, label); }
    public OfByte withName(String s) { return new ByteValue(order, alignment, Objects.requireNonNull(s)); }
    public OfByte withoutName() { return new ByteValue(order, alignment, null); }
  }
  static final class BooleanValue extends DoppioValue implements OfBoolean {
    BooleanValue(ByteOrder o, long a, String s) { super(boolean.class, 1, o, a, s); }
    public OfBoolean withOrder(ByteOrder o) { return new BooleanValue(o, alignment, label); }
    public OfBoolean withByteAlignment(long n) { return new BooleanValue(order, n, label); }
    public OfBoolean withName(String s) { return new BooleanValue(order, alignment, Objects.requireNonNull(s)); }
    public OfBoolean withoutName() { return new BooleanValue(order, alignment, null); }
  }
  static final class CharValue extends DoppioValue implements OfChar {
    CharValue(ByteOrder o, long a, String s) { super(char.class, 2, o, a, s); }
    public OfChar withOrder(ByteOrder o) { return new CharValue(o, alignment, label); }
    public OfChar withByteAlignment(long n) { return new CharValue(order, n, label); }
    public OfChar withName(String s) { return new CharValue(order, alignment, Objects.requireNonNull(s)); }
    public OfChar withoutName() { return new CharValue(order, alignment, null); }
  }
  static final class ShortValue extends DoppioValue implements OfShort {
    ShortValue(ByteOrder o, long a, String s) { super(short.class, 2, o, a, s); }
    public OfShort withOrder(ByteOrder o) { return new ShortValue(o, alignment, label); }
    public OfShort withByteAlignment(long n) { return new ShortValue(order, n, label); }
    public OfShort withName(String s) { return new ShortValue(order, alignment, Objects.requireNonNull(s)); }
    public OfShort withoutName() { return new ShortValue(order, alignment, null); }
  }
  static final class IntValue extends DoppioValue implements OfInt {
    IntValue(ByteOrder o, long a, String s) { super(int.class, 4, o, a, s); }
    public OfInt withOrder(ByteOrder o) { return new IntValue(o, alignment, label); }
    public OfInt withByteAlignment(long n) { return new IntValue(order, n, label); }
    public OfInt withName(String s) { return new IntValue(order, alignment, Objects.requireNonNull(s)); }
    public OfInt withoutName() { return new IntValue(order, alignment, null); }
  }
  static final class FloatValue extends DoppioValue implements OfFloat {
    FloatValue(ByteOrder o, long a, String s) { super(float.class, 4, o, a, s); }
    public OfFloat withOrder(ByteOrder o) { return new FloatValue(o, alignment, label); }
    public OfFloat withByteAlignment(long n) { return new FloatValue(order, n, label); }
    public OfFloat withName(String s) { return new FloatValue(order, alignment, Objects.requireNonNull(s)); }
    public OfFloat withoutName() { return new FloatValue(order, alignment, null); }
  }
  static final class LongValue extends DoppioValue implements OfLong {
    LongValue(ByteOrder o, long a, String s) { super(long.class, 8, o, a, s); }
    public OfLong withOrder(ByteOrder o) { return new LongValue(o, alignment, label); }
    public OfLong withByteAlignment(long n) { return new LongValue(order, n, label); }
    public OfLong withName(String s) { return new LongValue(order, alignment, Objects.requireNonNull(s)); }
    public OfLong withoutName() { return new LongValue(order, alignment, null); }
  }
  static final class DoubleValue extends DoppioValue implements OfDouble {
    DoubleValue(ByteOrder o, long a, String s) { super(double.class, 8, o, a, s); }
    public OfDouble withOrder(ByteOrder o) { return new DoubleValue(o, alignment, label); }
    public OfDouble withByteAlignment(long n) { return new DoubleValue(order, n, label); }
    public OfDouble withName(String s) { return new DoubleValue(order, alignment, Objects.requireNonNull(s)); }
    public OfDouble withoutName() { return new DoubleValue(order, alignment, null); }
  }
}
