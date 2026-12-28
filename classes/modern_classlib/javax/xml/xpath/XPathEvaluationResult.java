package javax.xml.xpath;

import javax.xml.namespace.QName;
import org.w3c.dom.Node;

public interface XPathEvaluationResult<T> {
  XPathResultType type();
  T value();

  enum XPathResultType {
    ANY, BOOLEAN, NUMBER, STRING, NODESET, NODE;

    public static QName getQNameType(Class<?> type) {
      if (type == null) return null;
      if (type == Boolean.class) return XPathConstants.BOOLEAN;
      if (type == Integer.class || type == Long.class || type == Double.class || type == Number.class) {
        return XPathConstants.NUMBER;
      }
      if (type == String.class) return XPathConstants.STRING;
      if (Node.class.isAssignableFrom(type)) return XPathConstants.NODE;
      if (XPathNodes.class.isAssignableFrom(type)) return XPathConstants.NODESET;
      if (XPathEvaluationResult.class.isAssignableFrom(type)) return new QName(XPathConstants.STRING.getNamespaceURI(), "any");
      return null;
    }
  }
}
