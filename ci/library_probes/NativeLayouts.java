package probes;

import java.lang.foreign.*;
import java.lang.invoke.*;
import java.nio.file.Path;
import static java.lang.foreign.ValueLayout.*;

public final class NativeLayouts {
  static MethodHandle triple;
  static MemorySegment larger(MemorySegment a,MemorySegment b) {
    if (a.address()==0 && b.address()==0) return MemorySegment.NULL;
    return a.get(JAVA_INT,0)>b.get(JAVA_INT,0) ? a : b;
  }
  static Arena owner;
  static MemorySegment change(MemorySegment pair,int n) {
    var copy=owner.allocate(16,8);
    copy.set(JAVA_INT,0,pair.get(JAVA_INT,0)+n);
    copy.set(JAVA_DOUBLE,8,pair.get(JAVA_DOUBLE,8)*2);
    return copy;
  }
  static MemorySegment swap(MemorySegment sample) {
    var copy=owner.allocate(32,8);
    copy.asSlice(0,16).copyFrom(sample.asSlice(16,16));
    copy.asSlice(16,16).copyFrom(sample.asSlice(0,16));
    return copy;
  }
  static MemorySegment visitRange(MemorySegment cursor,MemorySegment range) {
    var copy=owner.allocate(24,8);
    if (range.get(ADDRESS,8).address()==0) return copy;
    var ptr=ADDRESS.withTargetLayout(JAVA_INT);
    MemorySegment data=cursor.get(ptr,8);
    if (data.address()!=range.get(ptr,8).address()) return copy;
    data.set(JAVA_INT,0,data.get(JAVA_INT,0)+3);
    copy.set(JAVA_INT,0,range.get(JAVA_INT,0)-1);
    copy.asSlice(8,8).copyFrom(range.asSlice(16,8));
    copy.set(ADDRESS,16,data);
    return copy;
  }
  static int invoked;
  static MemorySegment external(MemorySegment cursor) {
    invoked++;
    var copy=owner.allocate(16,8);
    copy.set(ADDRESS,8,owner.allocate(JAVA_INT));
    return copy;
  }
  static int throwing(int x) throws Exception { return x; }
  static int callback(int x) {
    try { return (int)triple.invokeExact(x)+2; }
    catch (Throwable failure) { return -1; }
  }
  static void unions(Linker linker,SymbolLookup lib,Arena arena,StructLayout pair) throws Throwable {
    var narrow=MemoryLayout.unionLayout(JAVA_INT,JAVA_DOUBLE);
    var tag=arena.allocate(narrow);
    tag.set(JAVA_INT,0,12);
    var change=linker.downcallHandle(lib.findOrThrow("change_tag"),FunctionDescriptor.of(narrow,narrow));
    MemorySegment updated=(MemorySegment)change.invokeExact((SegmentAllocator)arena,tag);
    check(tag.get(JAVA_INT,0)==12 && updated.get(JAVA_INT,0)==21);
    var coordinates=MemoryLayout.sequenceLayout(2,JAVA_DOUBLE);
    var mixed=MemoryLayout.unionLayout(pair,coordinates);
    var reversedPair=MemoryLayout.structLayout(JAVA_DOUBLE,JAVA_INT,MemoryLayout.paddingLayout(4));
    var reverse=MemoryLayout.unionLayout(coordinates,reversedPair);
    var input=arena.allocate(mixed);
    input.set(JAVA_INT,0,-7);
    input.set(JAVA_DOUBLE,8,4.5);
    var order=linker.downcallHandle(lib.findOrThrow("change_order"),FunctionDescriptor.of(reverse,mixed,narrow));
    MemorySegment out=(MemorySegment)order.invokeExact((SegmentAllocator)arena,input,updated);
    check(out.get(JAVA_INT,8)==14 && out.get(JAVA_DOUBLE,0)==5.25);
    System.out.println("union|narrow-member|struct|array|mixed-registers");
  }
  static void check(boolean ok) { if (!ok) throw new AssertionError(); }
  public static void main(String[] args) throws Throwable {
    Linker linker=Linker.nativeLinker();
    StructLayout pair=MemoryLayout.structLayout(JAVA_INT,MemoryLayout.paddingLayout(4),JAVA_DOUBLE);
    try (Arena arena=Arena.ofConfined()) {
      SymbolLookup lib=SymbolLookup.libraryLookup(Path.of(args[0]),arena);
      if (args.length>1 && args[1].equals("restricted")) {
        try {
          linker.downcallHandle(lib.findOrThrow("adjust"),FunctionDescriptor.of(JAVA_LONG,JAVA_LONG));
          throw new AssertionError();
        } catch (IllegalArgumentException expected) { System.out.println("mismatch"); }
        try {
          var unchecked=linker.downcallHandle(lib.findOrThrow("mark"),FunctionDescriptor.of(ADDRESS,ADDRESS));
          MemorySegment ignored=(MemorySegment)unchecked.invokeExact(MemorySegment.ofAddress(1024));
          throw new AssertionError(ignored);
        } catch (IllegalArgumentException expected) { System.out.println("raw-denied"); }
        // Restoring the same bytes with a numeric store cannot revive
        // the authority of a previous typed pointer.
        var slot=arena.allocate(ADDRESS);
        var live=arena.allocate(JAVA_LONG);
        slot.set(ADDRESS,0,live);
        slot.set(JAVA_LONG,0,live.address());
        try {
          slot.get(ADDRESS.withTargetLayout(JAVA_LONG),0);
          throw new AssertionError();
        } catch (UnsupportedOperationException expected) {
          System.out.println("numeric-overwrite-denied");
        }
        var shape=MemoryLayout.structLayout(JAVA_INT,MemoryLayout.paddingLayout(4),ADDRESS);
        var foreign=linker.downcallHandle(lib.findOrThrow("unregistered_pointer"),FunctionDescriptor.of(shape));
        MemorySegment out=arena.allocate(shape);
        try {
          MemorySegment ignored=(MemorySegment)foreign.invokeExact((SegmentAllocator)SegmentAllocator.slicingAllocator(out));
          throw new AssertionError(ignored);
        } catch (IllegalArgumentException expected) {
          check(out.get(JAVA_LONG,8)==0);
          System.out.println("struct-pointer-denied");
        }
        owner=arena;
        var cb=FunctionDescriptor.of(shape,shape);
        var stub=linker.upcallStub(MethodHandles.lookup().findStatic(NativeLayouts.class,"external",cb.toMethodType()),
            cb,arena);
        var call=linker.downcallHandle(lib.findOrThrow("visit_external"),FunctionDescriptor.of(shape,ADDRESS,JAVA_INT));
        for (int inbound=1;inbound>=0;inbound--) {
          try {
            MemorySegment ignored=(MemorySegment)call.invokeExact((SegmentAllocator)arena,stub,inbound);
            throw new AssertionError(ignored);
          } catch (IllegalArgumentException expected) {
            check(invoked==1-inbound);
            System.out.println(inbound==1?"callback-input-denied":"callback-output-denied");
          }
        }
        return;
      }
      var adjust=linker.downcallHandle(lib.findOrThrow("adjust"),FunctionDescriptor.of(pair,pair,JAVA_DOUBLE),
          Linker.Option.captureCallState("errno"));
      MemorySegment state=arena.allocate(Linker.Option.captureStateLayout());
      var sample=MemoryLayout.structLayout(pair,pair);
      MemorySegment data=arena.allocate(sample);
      data.set(JAVA_INT,0,7);
      data.set(JAVA_DOUBLE,8,3.25);
      MemorySegment input=data.asSlice(0,pair);
      MemorySegment result=(MemorySegment)adjust.invokeExact((SegmentAllocator)arena,state,input,2.0);
      check(state.get(JAVA_INT,0)==63 && input.get(JAVA_INT,0)==7);
      check(result.get(JAVA_INT,0)==17 && result.get(JAVA_DOUBLE,8)==6.5);
      System.out.println("struct|argument|return|padding|allocator|errno");
      data.asSlice(16,pair).copyFrom(result);
      var combine=linker.downcallHandle(FunctionDescriptor.of(JAVA_DOUBLE,sample));
      check((double)combine.invokeExact(lib.findOrThrow("combine"),data)==133.25);
      var slot=MemoryLayout.unionLayout(JAVA_LONG,JAVA_DOUBLE);
      var shift=linker.downcallHandle(lib.findOrThrow("shift_bits"),FunctionDescriptor.of(JAVA_LONG,slot));
      MemorySegment word=arena.allocate(slot);
      word.set(JAVA_LONG,0,0x1234567890123456L);
      check((long)shift.invokeExact(word)==0x091a2b3c48091a2bL);
      SequenceLayout coordinates=MemoryLayout.sequenceLayout(3,JAVA_INT);
      StructLayout points=MemoryLayout.structLayout(coordinates);
      MemorySegment coords=arena.allocate(points);
      coords.set(JAVA_INT,0,3); coords.set(JAVA_INT,4,-26); coords.set(JAVA_INT,8,8);
      var sumPoints=linker.downcallHandle(lib.findOrThrow("sum_points"),FunctionDescriptor.of(JAVA_INT,points));
      check((int)sumPoints.invokeExact(coords)==-15);
      System.out.println("nested|unbound|union|array");
      unions(linker,lib,arena,pair);
      FunctionDescriptor sequence=FunctionDescriptor.of(JAVA_LONG,coordinates);
      check(sequence.toMethodType().equals(MethodType.methodType(long.class,MemorySegment.class)));
      check(sequence.equals(FunctionDescriptor.of(JAVA_LONG,coordinates)));
      check(ADDRESS.withTargetLayout(sample).withName("p").toString().equals("a8(p):[[i4x4d8][i4x4d8]]"));
      check(slot.toString().equals("[j8|d8]") && sequence.toString().equals("([3:i4])j8"));
      check(FunctionDescriptor.ofVoid(JAVA_INT).toString().equals("(i4)v"));
      try {
        linker.downcallHandle(sequence);
        throw new AssertionError();
      } catch (IllegalArgumentException expected) { }
      try {
        FunctionDescriptor.ofVoid(MemoryLayout.paddingLayout(4));
        throw new AssertionError();
      } catch (IllegalArgumentException expected) { }
      System.out.println("descriptor|carriers|invalid");
      var pointer=linker.downcallHandle(lib.findOrThrow("mark"),
          FunctionDescriptor.of(ADDRESS.withTargetLayout(JAVA_INT),ADDRESS));
      MemorySegment buf=arena.allocate(8,4);
      MemorySegment alias=(MemorySegment)pointer.invokeExact(buf);
      check(alias.address()==buf.address()+4 && alias.byteSize()==4 && buf.get(JAVA_INT,0)==71);
      alias.set(JAVA_INT,0,-36);
      check(buf.get(JAVA_INT,4)==-36);
      check(((MemorySegment)pointer.invokeExact(MemorySegment.NULL)).address()==0);
      System.out.println("pointer|interior|alias|null");
      var bump=lib.findOrThrow("bump_alias");
      var mutate=FunctionDescriptor.of(JAVA_INT,ADDRESS,ADDRESS);
      int[] numbers={1,20,30};
      MemorySegment array=MemorySegment.ofArray(numbers);
      MemorySegment second=MemorySegment.ofArray(numbers).asSlice(4);
      var ordinary=linker.downcallHandle(bump,mutate);
      try {
        int invalid=(int)ordinary.invokeExact(array,second);
        throw new AssertionError(invalid);
      } catch (IllegalArgumentException expected) { }
      var fast=linker.downcallHandle(bump,mutate,Linker.Option.critical(true));
      check((int)fast.invokeExact(array,second)==25 && numbers[1]==25);
      var direct=java.nio.ByteBuffer.allocateDirect(20).order(java.nio.ByteOrder.nativeOrder());
      direct.putInt(8,72);
      MemorySegment part=MemorySegment.ofBuffer(direct.position(4));
      check((int)ordinary.invokeExact(part,part.asSlice(4))==77 && direct.getInt(8)==77);
      var wide=linker.downcallHandle(lib.findOrThrow("bump_long"),
          FunctionDescriptor.of(JAVA_LONG,ADDRESS),Linker.Option.critical(true));
      long[] values={1,9007199254740993L,3};
      check((long)wide.invokeExact(MemorySegment.ofArray(values).asSlice(8,8))==9007199254740994L);
      check(values[1]==9007199254740994L && values[0]==1 && values[2]==3);
      System.out.println("critical|heap|alias|long|direct");
      var byValue=MemorySegment.ofArray(new int[]{2,3,4});
      check((int)sumPoints.invokeExact(byValue)==9);
      System.out.println("heap-struct|by-value");
      var sum=linker.downcallHandle(lib.findOrThrow("accumulate"),
          FunctionDescriptor.of(JAVA_DOUBLE,JAVA_INT,JAVA_DOUBLE,JAVA_DOUBLE,JAVA_DOUBLE),
          Linker.Option.firstVariadicArg(1));
      check((double)sum.invokeExact(3,1.25,2.5,-7.0)==-3.25);
      System.out.println("variadic|promoted");
      var unary=FunctionDescriptor.of(JAVA_INT,JAVA_INT);
      triple=linker.downcallHandle(lib.findOrThrow("triple"),unary);
      MethodHandle throwing=MethodHandles.lookup().findStatic(NativeLayouts.class,"throwing",unary.toMethodType());
      try {
        linker.upcallStub(throwing,unary,arena);
        throw new AssertionError("declared exception accepted");
      } catch (IllegalArgumentException expected) { System.out.println("reject-throwing"); }
      var stub=linker.upcallStub(MethodHandles.lookup().findStatic(NativeLayouts.class,"callback",unary.toMethodType()),
          unary,arena);
      var apply=linker.downcallHandle(lib.findOrThrow("transform"),FunctionDescriptor.of(JAVA_INT,ADDRESS,JAVA_INT));
      check((int)apply.invokeExact(stub,6)==43);
      System.out.println("upcall|nested-native|callback");
      var ptr=ADDRESS.withTargetLayout(JAVA_INT);
      var choose=FunctionDescriptor.of(ptr,ptr,ptr);
      var select=linker.upcallStub(MethodHandles.lookup().findStatic(NativeLayouts.class,"larger",choose.toMethodType()),
          choose,arena);
      var maximum=linker.downcallHandle(lib.findOrThrow("select_max"),FunctionDescriptor.of(ptr,ADDRESS,ADDRESS));
      coords.set(JAVA_INT,4,27);
      MemorySegment best=(MemorySegment)maximum.invokeExact(coords,select);
      check(best.get(JAVA_INT,0)==27 && best.address()==coords.address()+4);
      best.set(JAVA_INT,0,-1);
      check(coords.get(JAVA_INT,4)==-1);
      check(((MemorySegment)maximum.invokeExact(MemorySegment.NULL,select)).address()==0);
      System.out.println("callback|pointer-args|pointer-result|alias");
      owner=arena;
      var op=FunctionDescriptor.of(pair,pair,JAVA_INT);
      var visit=linker.upcallStub(MethodHandles.lookup().findStatic(NativeLayouts.class,"change",op.toMethodType()),
          op,arena);
      var visitPair=linker.downcallHandle(lib.findOrThrow("visit_pair"),FunctionDescriptor.of(pair,ADDRESS,pair));
      var updated=(MemorySegment)visitPair.invokeExact((SegmentAllocator)arena,visit,input);
      check(updated.get(JAVA_INT,0)==19 && updated.get(JAVA_DOUBLE,8)==6.5);
      var flip=FunctionDescriptor.of(sample,sample);
      var reverse=linker.upcallStub(MethodHandles.lookup().findStatic(NativeLayouts.class,"swap",flip.toMethodType()),
          flip,arena);
      var visitSample=linker.downcallHandle(lib.findOrThrow("visit_sample"),FunctionDescriptor.of(sample,ADDRESS,sample));
      var flipped=(MemorySegment)visitSample.invokeExact((SegmentAllocator)arena,reverse,data);
      check(flipped.get(JAVA_INT,0)==17 && flipped.get(JAVA_DOUBLE,8)==6.5);
      check(flipped.get(JAVA_INT,16)==7 && flipped.get(JAVA_DOUBLE,24)==3.25);
      System.out.println("callback|struct|nested|register-and-memory");
      var cursor=MemoryLayout.structLayout(JAVA_INT,MemoryLayout.paddingLayout(4),ptr);
      var range=MemoryLayout.structLayout(cursor,ptr);
      var advance=linker.downcallHandle(lib.findOrThrow("advance_range"),FunctionDescriptor.of(range,range));
      MemorySegment count=arena.allocate(range);
      count.set(JAVA_INT,0,3);
      count.set(ADDRESS,8,coords);
      count.set(ADDRESS,16,coords.asSlice(8));
      int before=coords.get(JAVA_INT,0);
      MemorySegment next=(MemorySegment)advance.invokeExact((SegmentAllocator)arena,count);
      check(next.get(JAVA_INT,0)==2 && count.get(JAVA_INT,0)==3);
      check(next.get(ptr,8).address()==coords.address()+4 && next.get(ptr,16).address()==coords.address()+8);
      check(count.get(ptr,8).address()==coords.address() && coords.get(JAVA_INT,0)==before+17);
      next.get(ptr,8).set(JAVA_INT,0,241);
      check(coords.get(JAVA_INT,4)==241);
      var empty=(MemorySegment)advance.invokeExact((SegmentAllocator)arena,arena.allocate(range));
      check(empty.get(ADDRESS,8).address()==0 && empty.get(ADDRESS,16).address()==0);
      System.out.println("struct|pointer-fields|interior|alias|null");
      var visitType=FunctionDescriptor.of(range,cursor,range);
      var visitStub=linker.upcallStub(MethodHandles.lookup().findStatic(NativeLayouts.class,"visitRange",
          visitType.toMethodType()),visitType,arena);
      var visitRange=linker.downcallHandle(lib.findOrThrow("visit_range"),FunctionDescriptor.of(range,ADDRESS,range));
      MemorySegment visited=(MemorySegment)visitRange.invokeExact((SegmentAllocator)arena,visitStub,count);
      check(visited.get(JAVA_INT,0)==2 && count.get(JAVA_INT,0)==3);
      check(visited.get(ptr,8).address()==coords.address()+8 && visited.get(ptr,16).address()==coords.address()+4);
      check(coords.get(JAVA_INT,4)==244 && coords.get(JAVA_INT,8)==10);
      check(count.get(ptr,8).address()==coords.address());
      MemorySegment zero=(MemorySegment)visitRange.invokeExact((SegmentAllocator)arena,visitStub,arena.allocate(range));
      check(zero.get(ADDRESS,8).address()==0 && zero.get(ADDRESS,16).address()==0);
      System.out.println("callback|nested-pointer-fields|alias|null");
    }
    try {
      int n=(int)triple.invokeExact(1);
      throw new AssertionError(n);
    } catch (IllegalStateException expected) { System.out.println("closed"); }
  }
}
