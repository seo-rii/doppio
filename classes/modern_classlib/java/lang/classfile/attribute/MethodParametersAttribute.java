package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioMetadataAttributes;
import java.lang.classfile.Attribute;
import java.lang.classfile.MethodElement;
import java.util.Arrays;
import java.util.List;

public sealed interface MethodParametersAttribute extends Attribute<MethodParametersAttribute>, MethodElement permits
    DoppioMetadataAttributes.ParametersValue {
  List<MethodParameterInfo> parameters();
  static MethodParametersAttribute of(List<MethodParameterInfo> parameters) { return DoppioMetadataAttributes.methodParameters(parameters); }
  static MethodParametersAttribute of(MethodParameterInfo... parameters) { return of(Arrays.asList(parameters)); }
}
