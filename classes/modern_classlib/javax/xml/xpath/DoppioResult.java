package javax.xml.xpath;

import com.sun.org.apache.xpath.internal.jaxp.XPathExpressionImpl;
import com.sun.org.apache.xpath.internal.objects.XObject;
import java.io.IOException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.Iterator;
import java.util.Objects;
import javax.xml.namespace.QName;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import javax.xml.transform.TransformerException;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;

/** Preserve the XPath engine's native result type before any caller-requested
 * conversion. A variable resolver or function can change that type at runtime. */
final class DoppioResult<T> implements XPathEvaluationResult<T> {
  private final XPathResultType type;
  private final T value;

  private DoppioResult(XPathResultType type, T value) {
    this.type = type;
    this.value = value;
  }

  public XPathResultType type() { return type; }
  public T value() { return value; }

  static <T> T evaluate(XPathExpression expression, Object item, InputSource source, Class<T> type)
      throws XPathExpressionException {
    Objects.requireNonNull(type);
    if (type == XPathEvaluationResult.class) return type.cast(unconverted(expression, item, source));
    if (type != Boolean.class && type != String.class && type != Integer.class && type != Long.class &&
        type != Double.class && type != Node.class && type != XPathNodes.class) {
      throw new IllegalArgumentException("Unsupported XPath result " + type);
    }
    QName name = XPathResultType.getQNameType(type);
    Object value = source == null ? expression.evaluate(item, name) : expression.evaluate(source, name);
    if (type == Integer.class) value = ((Number) value).intValue();
    if (type == Long.class) value = ((Number) value).longValue();
    if (type == XPathNodes.class) value = new Nodes((NodeList) value);
    return type.cast(value);
  }

  private static XPathEvaluationResult<?> unconverted(XPathExpression expression, Object item, InputSource source)
      throws XPathExpressionException {
    // Only open the retained implementation's private evaluation entry.
    // Never invoke a private method on an application-supplied provider.
    if (expression.getClass() != XPathExpressionImpl.class) throw new IllegalArgumentException("Unsupported provider");
    try {
      if (source != null) {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        item = factory.newDocumentBuilder().parse(source);
      }
      Method eval = XPathExpressionImpl.class.getDeclaredMethod("eval", Object.class);
      eval.setAccessible(true);
      XObject result = (XObject) eval.invoke(expression, item);
      switch (result.getType()) {
        case XObject.CLASS_BOOLEAN: return new DoppioResult<>(XPathResultType.BOOLEAN, result.bool());
        case XObject.CLASS_NUMBER: return new DoppioResult<>(XPathResultType.NUMBER, result.num());
        case XObject.CLASS_STRING: return new DoppioResult<>(XPathResultType.STRING, result.str());
        case XObject.CLASS_NODESET: return new DoppioResult<>(XPathResultType.NODESET, new Nodes(result.nodelist()));
        default: throw new XPathExpressionException("Unexpected XPath type " + result.getType());
      }
    } catch (InvocationTargetException e) {
      Throwable cause = e.getCause();
      if (cause.getCause() instanceof XPathFunctionException) throw (XPathFunctionException) cause.getCause();
      throw new XPathExpressionException(cause);
    } catch (ReflectiveOperationException | TransformerException | ParserConfigurationException | SAXException | IOException e) {
      throw new XPathExpressionException(e);
    }
  }

  private static final class Nodes implements XPathNodes {
    private final NodeList nodes;
    Nodes(NodeList nodes) { this.nodes = nodes; }
    public int size() { return nodes.getLength(); }
    public Node get(int index) {
      if (index < 0 || index >= size()) throw new IndexOutOfBoundsException("Index " + index);
      return nodes.item(index);
    }
    public Iterator<Node> iterator() {
      return new Iterator<Node>() {
        private int index;
        public boolean hasNext() { return index < size(); }
        public Node next() { return nodes.item(index++); }
      };
    }
  }
}
