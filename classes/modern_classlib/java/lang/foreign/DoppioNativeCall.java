package java.lang.foreign;

import java.lang.invoke.*;
import java.util.*;

/** Native call shape and the Java adapter for calls with memory operands. */
final class DoppioNativeCall {
  private final String signature;
  private final FunctionDescriptor descriptor;
  private final DoppioOption capture;
  private final boolean allowHeap;

  DoppioNativeCall(String signature, FunctionDescriptor descriptor, DoppioOption capture, boolean allowHeap) {
    this.allowHeap=allowHeap;
    this.signature=signature;
    this.descriptor=descriptor;
    this.capture=capture;
  }

  static boolean extended(String signature) {
    return signature.indexOf('{')>=0 || signature.indexOf('P')>=0 || signature.indexOf(':')>=0;
  }

  // Validate the actual offsets before delegating natural alignment to libffi.
  static String shape(MemoryLayout layout) {
    if (layout instanceof SequenceLayout) throw new IllegalArgumentException("Sequence outside native group");
    return memberShape(layout);
  }
  private static String memberShape(MemoryLayout layout) {
    if (layout instanceof ValueLayout) return String.valueOf(DoppioLinker.kind(layout));
    if (layout instanceof UnionLayout) {
      // A single machine scalar storage unit. Integer members take priority.
      MemoryLayout first=null;
      for (MemoryLayout member : ((GroupLayout)layout).memberLayouts()) {
        if (!(member instanceof ValueLayout) || member instanceof AddressLayout ||
            member.byteSize()!=layout.byteSize() || member.byteAlignment()!=layout.byteAlignment())
          throw new IllegalArgumentException("Unsupported union members");
        char kind=DoppioLinker.kind(member);
        if (first==null || (kind!='D' && kind!='F')) first=member;
      }
      if (first==null) throw new IllegalArgumentException("Empty union");
      return "{"+shape(first)+"}";
    }
    if (layout instanceof SequenceLayout) {
      SequenceLayout sequence=(SequenceLayout)layout;
      if (sequence.elementCount()<1 || sequence.elementCount()>256 ||
          sequence.byteAlignment()!=sequence.elementLayout().byteAlignment())
        throw new IllegalArgumentException("Unsupported array member");
      String element=memberShape(sequence.elementLayout());
      if (sequence.elementCount()*element.length()>512) throw new IllegalArgumentException("Array too large");
      StringBuilder shape=new StringBuilder("{");
      for (long i=0;i<sequence.elementCount();i++) shape.append(element);
      return shape.append('}').toString();
    }
    if (!(layout instanceof StructLayout)) throw new IllegalArgumentException("Expected native struct");
    long end=0,offset=0,alignment=1;
    StringBuilder shape=new StringBuilder("{");
    for (MemoryLayout field : ((GroupLayout)layout).memberLayouts()) {
      if (!(field instanceof PaddingLayout)) {
        long a=field.byteAlignment();
        if (offset!=align(end,a)) throw new IllegalArgumentException("Non-native field offset");
        String member=memberShape(field);
        shape.append(member);
        end=offset+field.byteSize();
        alignment=Math.max(alignment,a);
      }
      offset+=field.byteSize();
    }
    if (end==0 || layout.byteAlignment()!=alignment || layout.byteSize()!=align(end,alignment))
      throw new IllegalArgumentException("Non-native structure size");
    return shape.append('}').toString();
  }
  private static long align(long n,long a) { return Math.addExact(n,a-1)&-a; }

  MethodHandle handle() throws ReflectiveOperationException {
    MethodType type=descriptor.toMethodType();
    if (capture!=null) type=type.insertParameterTypes(0,MemorySegment.class);
    if (descriptor.returnLayout().orElse(null) instanceof GroupLayout)
      type=type.insertParameterTypes(0,SegmentAllocator.class);
    MethodHandle invoke=MethodHandles.publicLookup().findStatic(DoppioLinker.class,"invokeNative",
        MethodType.methodType(Object.class,Object.class,MemorySegment.class,Object[].class));
    return invoke.bindTo(this).asCollector(Object[].class,type.parameterCount())
        .asType(type.insertParameterTypes(0,MemorySegment.class));
  }

  static MemorySegment pointer(long word, AddressLayout layout, MemorySegment[] views) {
    if (word==0) return MemorySegment.NULL;
    int index=(int)(word>>>32);
    long offset=word&0xffffffffL;
    MemoryLayout target=layout.targetLayout().orElse(null);
    return views[index].asSlice(offset,target==null ? 0 : target.byteSize(),
        target==null ? 1 : target.byteAlignment());
  }

  static int pointerFields(String abi) {
    int count=0,depth=0;
    for (int i=0;i<abi.length();i++) {
      char c=abi.charAt(i);
      if (c=='{') depth++;
      else if (c=='}') depth--;
      else if (depth>0 && c=='P') count++;
    }
    return count;
  }

  private static void addresses(MemoryLayout layout,long offset,List<Long> offsets) {
    if (layout instanceof AddressLayout) offsets.add(offset);
    else if (layout instanceof StructLayout) {
      for (MemoryLayout member : ((StructLayout)layout).memberLayouts()) {
        addresses(member,offset,offsets);
        offset+=member.byteSize();
      }
    } else if (layout instanceof SequenceLayout) {
      SequenceLayout seq=(SequenceLayout)layout;
      for (long i=0;i<seq.elementCount();i++) {
        addresses(seq.elementLayout(),offset,offsets);
        offset+=seq.elementLayout().byteSize();
      }
    }
  }

  Object invoke(DoppioSegment symbol,Object[] args) throws Throwable {
    DoppioLinker.Function function=DoppioLinker.validate(symbol,signature);
    if (function.library==null && function.target==null) throw new IllegalArgumentException("Unknown function");
    List<MemoryLayout> params=descriptor.argumentLayouts();
    MemoryLayout result=descriptor.returnLayout().orElse(null);
    int n=params.size(),cursor=0;
    int embedded=pointerFields(signature);
    MemorySegment[] views=new MemorySegment[n+1+embedded];
    int next=n+1;
    long[] words=new long[n];
    DoppioArena[] held=new DoppioArena[n+3+embedded];
    int used=0;
    DoppioSegment state=null;
    int[] error=null;
    symbol.arena.acquire();
    held[used++]=symbol.arena;
    try {
      if (result instanceof GroupLayout) {
        DoppioSegment out=(DoppioSegment)((SegmentAllocator)args[cursor++]).allocate(result);
        out.arena.acquire();
        held[used++]=out.arena;
        out.check(0,result.byteSize(),result.byteAlignment(),true);
        views[0]=out;
      }
      if (capture!=null) {
        state=(DoppioSegment)args[cursor++];
        state.arena.acquire();
        held[used++]=state.arena;
        state.check(0,4,4,true);
        if (capture.value!=0) error=new int[1];
      }
      for (int i=0;i<n;i++) {
        Object value=args[cursor++];
        MemoryLayout layout=params.get(i);
        if (layout instanceof AddressLayout || layout instanceof GroupLayout) {
          DoppioSegment view=(DoppioSegment)Objects.requireNonNull(value);
          view.arena.acquire();
          held[used++]=view.arena;
          if (layout instanceof GroupLayout) view.check(0,layout.byteSize(),layout.byteAlignment(),false);
          // By-value arguments may always reside on the heap. Passing a
          // pointer to array storage requires explicit critical access.
          if (layout instanceof AddressLayout && !view.isNative() && !allowHeap)
            throw new IllegalArgumentException("Heap access disabled");
          views[i+1]=view;
          if (embedded!=0 && layout instanceof StructLayout) {
            List<Long> offsets=new ArrayList<>();
            addresses(layout,0,offsets);
            for (long offset : offsets) {
              DoppioSegment target=view.trackedPointer(offset);
              target.arena.acquire();
              held[used++]=target.arena;
              views[next++]=target;
            }
          }
        } else words[i]=DoppioLinker.bits(DoppioLinker.kind(layout),value);
      }
      if (function.target!=null) {
        if (error!=null) state.set(ValueLayout.JAVA_INT,0,0);
        Object returned=function.target.invokeWithArguments(Arrays.copyOfRange(args,cursor-n,cursor));
        if (result instanceof GroupLayout) {
          views[0].copyFrom(((MemorySegment)returned).asSlice(0,result.byteSize()));
          return views[0];
        }
        return returned;
      }
      long raw=DoppioLinker.callNative(function,words,views,error);
      if (error!=null) state.set(ValueLayout.JAVA_INT,0,error[0]);
      if (result==null) return null;
      if (result instanceof GroupLayout) {
        if (embedded!=0) {
          List<Long> offsets=new ArrayList<>();
          addresses(result,0,offsets);
          for (long offset : offsets) {
            long reference=views[0].get(ValueLayout.JAVA_LONG,offset);
            MemorySegment target=reference==0 ? MemorySegment.NULL :
                views[(int)(reference>>>32)].asSlice(reference&0xffffffffL);
            views[0].set(ValueLayout.ADDRESS,offset,target);
          }
        }
        return views[0];
      }
      if (result instanceof AddressLayout) return pointer(raw,(AddressLayout)result,views);
      return DoppioLinker.scalar(DoppioLinker.kind(result),raw);
    } finally {
      while (used>0) held[--used].release();
    }
  }
}
