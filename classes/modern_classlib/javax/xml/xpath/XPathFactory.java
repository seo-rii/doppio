package javax.xml.xpath;

import com.sun.org.apache.xpath.internal.jaxp.XPathFactoryImpl;
import java.util.Objects;
import javax.xml.namespace.NamespaceContext;
import javax.xml.namespace.QName;
import org.xml.sax.InputSource;

public abstract class XPathFactory {
  public static final String DEFAULT_PROPERTY_NAME = "javax.xml.xpath.XPathFactory";
  public static final String DEFAULT_OBJECT_MODEL_URI = "http://java.sun.com/jaxp/xpath/dom";
  protected XPathFactory() {}

  public static XPathFactory newDefaultInstance() { return new DefaultFactory(); }

  public static XPathFactory newInstance() {
    try { return newInstance(DEFAULT_OBJECT_MODEL_URI); }
    catch (XPathFactoryConfigurationException e) { throw new RuntimeException(e); }
  }

  private static void check(String uri) {
    if (uri.isEmpty()) throw new IllegalArgumentException("Empty object model");
  }

  private static XPathFactory provider(String uri, XPathFactory factory) throws XPathFactoryConfigurationException {
    if (factory == null || !factory.isObjectModelSupported(uri)) throw new XPathFactoryConfigurationException(uri);
    return factory.getClass() == XPathFactoryImpl.class ? newDefaultInstance() : factory;
  }

  public static XPathFactory newInstance(String uri) throws XPathFactoryConfigurationException {
    check(uri);
    ClassLoader loader = Thread.currentThread().getContextClassLoader();
    return provider(uri, new XPathFactoryFinder(loader).newFactory(uri));
  }

  public static XPathFactory newInstance(String uri, String name, ClassLoader loader)
      throws XPathFactoryConfigurationException {
    check(uri);
    if (loader == null) loader = Thread.currentThread().getContextClassLoader();
    return provider(uri, new XPathFactoryFinder(loader).createInstance(name));
  }

  public abstract boolean isObjectModelSupported(String uri);
  public abstract void setFeature(String name, boolean value) throws XPathFactoryConfigurationException;
  public abstract boolean getFeature(String name) throws XPathFactoryConfigurationException;
  public abstract void setXPathVariableResolver(XPathVariableResolver resolver);
  public abstract void setXPathFunctionResolver(XPathFunctionResolver resolver);
  public abstract XPath newXPath();

  public void setProperty(String name, String value) { throw new UnsupportedOperationException(); }
  public String getProperty(String name) { throw new UnsupportedOperationException(); }

  private static final class DefaultFactory extends XPathFactoryImpl {
    private static final String[] NAMES = {"jdk.xml.xpathExprGrpLimit", "jdk.xml.xpathExprOpLimit", "jdk.xml.xpathTotalOpLimit"};
    private final int[] limits = {10, 100, 10000};

    DefaultFactory() {
      for (String name : NAMES) {
        String value = System.getProperty(name);
        if (value != null && !value.isEmpty()) setProperty(name, value);
      }
    }

    private static int index(String name) {
      Objects.requireNonNull(name);
      for (int i = 0; i < NAMES.length; ++i) if (NAMES[i].equals(name)) return i;
      throw new IllegalArgumentException("Unknown XPath property " + name);
    }

    public void setProperty(String name, String value) {
      limits[index(name)] = Math.max(0, Integer.parseInt(Objects.requireNonNull(value)));
    }
    public String getProperty(String name) { return Integer.toString(limits[index(name)]); }
    public XPath newXPath() { return new CheckedXPath(super.newXPath(), limits[0], limits[1]); }
  }

  // The retained JAXP provider predates the standalone XPath limits.
  // Count expression groups separately from function invocations, skipping
  // string literals and names. Actual parsing and evaluation remain in Xalan.
  private static final class CheckedXPath implements XPath {
    private final XPath xpath;
    private final int maxGroups, maxOps;
    CheckedXPath(XPath xpath, int groups, int ops) {
      this.xpath = xpath;
      maxGroups = groups;
      maxOps = ops;
    }

    private String check(String expression) throws XPathExpressionException {
      int groups = 0, ops = 0;
      boolean name = false;
      for (int i = 0; i < expression.length(); ++i) {
        char ch = expression.charAt(i);
        if (Character.isWhitespace(ch)) continue;
        if (ch == '\'' || ch == '"') {
          while (++i < expression.length() && expression.charAt(i) != ch) {}
        } else if (Character.isLetter(ch) || ch == '_') {
          int start = i;
          while (i + 1 < expression.length()) {
            char next = expression.charAt(i + 1);
            if (!Character.isLetterOrDigit(next) && "_-.:".indexOf(next) < 0) break;
            i++;
          }
          String word = expression.substring(start, i + 1);
          if (word.equals("and") || word.equals("or") || word.equals("div") || word.equals("mod")) ops++;
          name = true;
          continue;
        } else if (ch == '(') {
          if (!name) groups++;
          ops++;
        } else if ("+-*=<>/|[@!$".indexOf(ch) >= 0) {
          if (i + 1 < expression.length() && (ch == '/' && expression.charAt(i + 1) == '/' ||
              "<>!".indexOf(ch) >= 0 && expression.charAt(i + 1) == '=')) i++;
          ops++;
        }
        name = false;
      }
      if ((maxGroups > 0 && groups > maxGroups) || (maxOps > 0 && ops > maxOps)) {
        throw new XPathExpressionException("XPath expression limit exceeded");
      }
      return expression;
    }

    public void reset() { xpath.reset(); }
    public void setXPathVariableResolver(XPathVariableResolver resolver) { xpath.setXPathVariableResolver(resolver); }
    public XPathVariableResolver getXPathVariableResolver() { return xpath.getXPathVariableResolver(); }
    public void setXPathFunctionResolver(XPathFunctionResolver resolver) { xpath.setXPathFunctionResolver(resolver); }
    public XPathFunctionResolver getXPathFunctionResolver() { return xpath.getXPathFunctionResolver(); }
    public void setNamespaceContext(NamespaceContext context) { xpath.setNamespaceContext(context); }
    public NamespaceContext getNamespaceContext() { return xpath.getNamespaceContext(); }
    public XPathExpression compile(String expression) throws XPathExpressionException {
      return xpath.compile(check(expression));
    }
    public Object evaluate(String expression, Object item, QName type) throws XPathExpressionException {
      return xpath.evaluate(check(expression), item, type);
    }
    public String evaluate(String expression, Object item) throws XPathExpressionException {
      return xpath.evaluate(check(expression), item);
    }
    public Object evaluate(String expression, InputSource source, QName type) throws XPathExpressionException {
      return xpath.evaluate(check(expression), source, type);
    }
    public String evaluate(String expression, InputSource source) throws XPathExpressionException {
      return xpath.evaluate(check(expression), source);
    }
  }
}
