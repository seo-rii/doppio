package javax.xml.xpath;

import javax.xml.namespace.QName;
import org.xml.sax.InputSource;

public interface XPathExpression {
  Object evaluate(Object item, QName type) throws XPathExpressionException;
  String evaluate(Object item) throws XPathExpressionException;
  Object evaluate(InputSource source, QName type) throws XPathExpressionException;
  String evaluate(InputSource source) throws XPathExpressionException;

  default <T> T evaluateExpression(Object item, Class<T> type) throws XPathExpressionException {
    return DoppioResult.evaluate(this, item, null, type);
  }
  default XPathEvaluationResult<?> evaluateExpression(Object item) throws XPathExpressionException {
    return evaluateExpression(item, XPathEvaluationResult.class);
  }
  default <T> T evaluateExpression(InputSource source, Class<T> type) throws XPathExpressionException {
    return DoppioResult.evaluate(this, null, java.util.Objects.requireNonNull(source), type);
  }
  default XPathEvaluationResult<?> evaluateExpression(InputSource source) throws XPathExpressionException {
    return evaluateExpression(source, XPathEvaluationResult.class);
  }
}
