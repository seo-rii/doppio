package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioBuilders;
import jdk.internal.doppio.classfile.DoppioClassReader;
public sealed interface Label permits DoppioBuilders.OwnedLabel, DoppioClassReader.BoundLabel {}
