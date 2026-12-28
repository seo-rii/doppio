package classes.modern_test;

import java.io.StringReader;
import java.util.*;
import javax.xml.namespace.QName;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.xpath.*;
import javax.xml.xpath.XPathEvaluationResult.XPathResultType;
import org.w3c.dom.*;
import org.xml.sax.InputSource;

public final class XmlXPath {
  private static final String XML = "<r>text<i id='a'>4</i><!-- comment --><?jump now?><i id='b'>9</i>tail</r>";

  private static void check(boolean condition) {
    if (!condition) throw new AssertionError();
  }
  private static InputSource xml() { return new InputSource(new StringReader(XML)); }

  public static void main(String[] args) throws Exception {
    Document doc = DocumentBuilderFactory.newDefaultNSInstance().newDocumentBuilder().parse(xml());
    Element root = doc.getDocumentElement();
    ElementTraversal traversal = (ElementTraversal) root;
    Element a = traversal.getFirstElementChild(), b = traversal.getLastElementChild();
    check(traversal.getChildElementCount() == 2 && a != b);
    check(((ElementTraversal) a).getNextElementSibling() == b && ((ElementTraversal) a).getPreviousElementSibling() == null);
    check(((ElementTraversal) b).getPreviousElementSibling() == a && ((ElementTraversal) b).getNextElementSibling() == null);
    check(((ElementTraversal) b).getFirstElementChild() == null);
    Element added = doc.createElement("extra");
    root.insertBefore(added, b);
    check(traversal.getChildElementCount() == 3 && ((ElementTraversal) added).getNextElementSibling() == b);
    root.removeChild(added);
    check(traversal.getChildElementCount() == 2);
    System.out.println("DOM|traversal|sibling|comments|mutation");

    XPathFactory factory = XPathFactory.newDefaultInstance();
    check(factory.isObjectModelSupported(XPathFactory.DEFAULT_OBJECT_MODEL_URI));
    XPath xpath = factory.newXPath();
    XPathExpression expression = xpath.compile("/r/i");
    XPathNodes nodes = expression.evaluateExpression(doc, XPathNodes.class);
    check(nodes.size() == 2 && nodes.get(0) == a && nodes.get(1) == b);
    StringBuilder values = new StringBuilder();
    for (Node node : nodes) values.append(node.getTextContent());
    check(values.toString().equals("49"));
    try { nodes.get(-1); throw new AssertionError(); } catch (IndexOutOfBoundsException expected) {}
    try { nodes.get(2); throw new AssertionError(); } catch (IndexOutOfBoundsException expected) {}
    check(expression.evaluateExpression(doc, Node.class) == a);
    check(xpath.evaluateExpression("/r/absent", doc, Node.class) == null);
    check(xpath.evaluateExpression("/r/absent", doc, XPathNodes.class).size() == 0);
    System.out.println("NODES|identity|document-order|empty|bounds");

    check(xpath.evaluateExpression("count(/r/i)", doc, Integer.class) == 2);
    check(xpath.evaluateExpression("sum(/r/i)", doc, Long.class) == 13L);
    check(xpath.evaluateExpression("sum(/r/i) div 2", xml(), Double.class) == 6.5);
    check(expression.evaluateExpression(xml(), Boolean.class));
    check(expression.evaluateExpression(xml(), String.class).equals("4"));
    check(XPathResultType.getQNameType(Integer.class).equals(XPathConstants.NUMBER));
    check(XPathResultType.getQNameType(Element.class).equals(XPathConstants.NODE));
    check(XPathResultType.getQNameType(Float.class) == null);
    try { expression.evaluateExpression(doc, Float.class); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    try { xpath.evaluateExpression("/r/i", doc, null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    System.out.println("TYPED|integer|long|double|string|boolean|unsupported");

    XPathEvaluationResult<?> sequence = expression.evaluateExpression(doc);
    check(sequence.type() == XPathResultType.NODESET && ((XPathNodes) sequence.value()).get(0) == a);
    check(expression.evaluateExpression(xml()).type() == XPathResultType.NODESET);
    check(xpath.evaluateExpression("count(/r/i)", xml()).value().equals(2.0));
    check(xpath.evaluateExpression("concat('x',/r/i[2])", doc).value().equals("x9"));
    check(xpath.evaluateExpression("/r/i[2] = 9", doc).type() == XPathResultType.BOOLEAN);
    Object[] slot = {"one"};
    xpath.setXPathVariableResolver(name -> slot[0]);
    XPathExpression variable = xpath.compile("$value");
    check(variable.evaluateExpression(doc).type() == XPathResultType.STRING);
    slot[0] = 7.0;
    check(variable.evaluateExpression(doc).type() == XPathResultType.NUMBER);
    System.out.println("INFER|nodeset|number|string|boolean|variable");

    String limit = "jdk.xml.xpathExprOpLimit";
    factory.setProperty(limit, "2");
    check(factory.getProperty(limit).equals("2"));
    try { factory.newXPath().compile("1 + 2 + 3 + 4"); throw new AssertionError(); }
    catch (XPathExpressionException expected) {}
    try { factory.getProperty("invalid-property"); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    try { factory.setProperty(limit, "invalid"); throw new AssertionError(); }
    catch (NumberFormatException expected) {}
    check(XPathFactory.newInstance().newXPath().evaluate("string(/r/i[1])", doc).equals("4"));
    System.out.println("FACTORY|default|discovery|operator-limit|validation");
  }
}
