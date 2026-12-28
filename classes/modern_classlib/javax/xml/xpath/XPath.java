package javax.xml.xpath;

import javax.xml.namespace.NamespaceContext;
import javax.xml.namespace.QName;
import org.xml.sax.InputSource;

public interface XPath {
  void reset();
  void setXPathVariableResolver(XPathVariableResolver resolver);
  XPathVariableResolver getXPathVariableResolver();
  void setXPathFunctionResolver(XPathFunctionResolver resolver);
  XPathFunctionResolver getXPathFunctionResolver();
  void setNamespaceContext(NamespaceContext context);
  NamespaceContext getNamespaceContext();
  XPathExpression compile(String expression) throws XPathExpressionException;
  Object evaluate(String expression, Object item, QName type) throws XPathExpressionException;
  String evaluate(String expression, Object item) throws XPathExpressionException;
  Object evaluate(String expression, InputSource source, QName type) throws XPathExpressionException;
  String evaluate(String expression, InputSource source) throws XPathExpressionException;

  default <T> T evaluateExpression(String expression, Object item, Class<T> type) throws XPathExpressionException {
    return compile(expression).evaluateExpression(item, type);
  }
  default XPathEvaluationResult<?> evaluateExpression(String expression, Object item) throws XPathExpressionException {
    return evaluateExpression(expression, item, XPathEvaluationResult.class);
  }
  default <T> T evaluateExpression(String expression, InputSource source, Class<T> type) throws XPathExpressionException {
    return compile(expression).evaluateExpression(source, type);
  }
  default XPathEvaluationResult<?> evaluateExpression(String expression, InputSource source) throws XPathExpressionException {
    return evaluateExpression(expression, source, XPathEvaluationResult.class);
  }
}
