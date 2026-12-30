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
    if (layout instanceof UnionLayout) return unionShape((UnionLayout)layout);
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
  // A union has no active-member tag at the ABI boundary. Merge all
  // alternatives into naturally aligned storage units. On SysV x86-64,
  // libffi combines these into eightbytes at the final enclosing offsets.
  private static String unionShape(UnionLayout layout) {
    long width=layout.byteAlignment(), size=layout.byteSize();
    if (size==0 || size%width!=0 || size/width>256)
      throw new IllegalArgumentException("Invalid union size");
    long alignment=1;
    MemoryLayout scalar=null;
    boolean single=true;
    boolean[] integer=new boolean[(int)(size/width)];
    for (MemoryLayout member : layout.memberLayouts()) {
      if (member instanceof PaddingLayout) throw new IllegalArgumentException("Padding in union");
      memberShape(member); // Validate all nested alignments and offsets.
      alignment=Math.max(alignment,member.byteAlignment());
      if (member instanceof ValueLayout && member.byteSize()==size) {
        char k=DoppioLinker.kind(member);
        if (scalar==null || (k!='D' && k!='F')) scalar=member;
      } else single=false;
      classify(member,0,width,integer);
    }
    if (alignment!=width) throw new IllegalArgumentException("Non-native union alignment");
    // Preserve existing registrations for equal-width scalars.
    if (single && scalar!=null) return "{"+shape(scalar)+"}";
    StringBuilder result=new StringBuilder("{");
    for (boolean integral : integer) {
      if (width==8) result.append(integral?'J':'D');
      else if (width==4) result.append(integral?'I':'F');
      else result.append(width==2?'S':'B');
    }
    return result.append('}').toString();
  }

  private static void classify(MemoryLayout layout,long offset,long width,boolean[] integer) {
    if (layout instanceof AddressLayout)
      throw new IllegalArgumentException("Ambiguous pointer in union");
    if (layout instanceof ValueLayout) {
      char k=DoppioLinker.kind(layout);
      if (k!='D' && k!='F') integer[(int)(offset/width)]=true;
    } else if (layout instanceof GroupLayout) {
      for (MemoryLayout field : ((GroupLayout)layout).memberLayouts()) {
        classify(field,offset,width,integer);
        if (layout instanceof StructLayout) offset+=field.byteSize();
      }
    } else if (layout instanceof SequenceLayout) {
      SequenceLayout sequence=(SequenceLayout)layout;
      for (long i=0;i<sequence.elementCount();i++) {
        classify(sequence.elementLayout(),offset,width,integer);
        offset+=sequence.elementLayout().byteSize();
      }
    }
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

  static List<Long> addresses(MemoryLayout layout) {
    List<Long> offsets=new ArrayList<>();
    addresses(layout,0,offsets);
    return offsets;
  }

  static void restorePointers(MemoryLayout layout,MemorySegment value,MemorySegment[] views) {
    for (long offset : addresses(layout)) {
      long reference=value.get(ValueLayout.JAVA_LONG,offset);
      MemorySegment target=reference==0 ? MemorySegment.NULL :
          views[(int)(reference>>>32)].asSlice(reference&0xffffffffL);
      value.set(ValueLayout.ADDRESS,offset,target);
    }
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
            for (long offset : addresses(layout)) {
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
        if (embedded!=0) restorePointers(result,views[0],views);
        return views[0];
      }
      if (result instanceof AddressLayout) return pointer(raw,(AddressLayout)result,views);
      return DoppioLinker.scalar(DoppioLinker.kind(result),raw);
    } finally {
      while (used>0) held[--used].release();
    }
  }
}
