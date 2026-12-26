package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioBuilders;
import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.reflect.AccessFlag;

public sealed interface FieldBuilder extends ClassFileBuilder<FieldElement, FieldBuilder> permits
    DoppioBuilders.FieldSink, DoppioBuilders.ForwardField {
  default FieldBuilder withFlags(int flags) { return with(DoppioClassReader.flags(flags, AccessFlag.Location.FIELD)); }
  default FieldBuilder withFlags(AccessFlag... flags) { return withFlags(DoppioBuilders.flags(flags, AccessFlag.Location.FIELD)); }
}
