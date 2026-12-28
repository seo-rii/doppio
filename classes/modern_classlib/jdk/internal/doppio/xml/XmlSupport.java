package jdk.internal.doppio.xml;

import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.sax.SAXSource;
import javax.xml.transform.stax.StAXSource;
import javax.xml.transform.stream.StreamSource;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.xml.sax.InputSource;

/** Operations used by the retained Xerces DOM and JAXP source classes. */
public final class XmlSupport {
  private XmlSupport() {}

  private static Element skip(Node node, boolean forward) {
    while (node != null) {
      if (node.getNodeType() == Node.ELEMENT_NODE) return (Element) node;
      if (node.getNodeType() == Node.ENTITY_REFERENCE_NODE) {
        Element child = skip(forward ? node.getFirstChild() : node.getLastChild(), forward);
        if (child != null) return child;
      }
      node = forward ? node.getNextSibling() : node.getPreviousSibling();
    }
    return null;
  }

  public static Element getFirstElementChild(Node node) { return skip(node.getFirstChild(), true); }
  public static Element getLastElementChild(Node node) { return skip(node.getLastChild(), false); }
  public static Element getPreviousElementSibling(Node node) { return skip(node.getPreviousSibling(), false); }
  public static Element getNextElementSibling(Node node) { return skip(node.getNextSibling(), true); }
  public static int getChildElementCount(Node parent) {
    int count = 0;
    for (Node child = parent.getFirstChild(); child != null; child = child.getNextSibling()) {
      if (child.getNodeType() == Node.ELEMENT_NODE) count++;
      if (child.getNodeType() == Node.ENTITY_REFERENCE_NODE) count += getChildElementCount(child);
    }
    return count;
  }

  // Look ahead only on streams we can restore, so an emptiness query
  // never consumes the first byte of a subsequent parse.
  private static boolean empty(InputStream bytes, Reader chars) {
    try {
      if (bytes != null) {
        if (!bytes.markSupported()) return false;
        bytes.mark(1);
        int first = bytes.read();
        bytes.reset();
        if (first != -1) return false;
      }
      if (chars != null) {
        if (!chars.markSupported()) return false;
        chars.mark(1);
        int first = chars.read();
        chars.reset();
        if (first != -1) return false;
      }
      return true;
    } catch (IOException e) { return false; }
  }

  public static boolean isEmpty(Object source) {
    if (source instanceof InputSource) {
      InputSource input = (InputSource) source;
      return input.getPublicId() == null && input.getSystemId() == null &&
          empty(input.getByteStream(), input.getCharacterStream());
    }
    if (source instanceof StreamSource) {
      StreamSource stream = (StreamSource) source;
      return stream.getPublicId() == null && stream.getSystemId() == null &&
          empty(stream.getInputStream(), stream.getReader());
    }
    if (source instanceof DOMSource) {
      DOMSource dom = (DOMSource) source;
      return dom.getSystemId() == null && (dom.getNode() == null || !dom.getNode().hasChildNodes());
    }
    if (source instanceof SAXSource) {
      InputSource input = ((SAXSource) source).getInputSource();
      return input == null || isEmpty(input);
    }
    if (source instanceof StAXSource) return false;
    throw new UnsupportedOperationException("Unknown Source implementation");
  }
}
