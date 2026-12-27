package java.security.interfaces;

import java.math.BigInteger;
import java.security.spec.AlgorithmParameterSpec;

public interface DSAParams extends AlgorithmParameterSpec {
  BigInteger getP();
  BigInteger getQ();
  BigInteger getG();
}
