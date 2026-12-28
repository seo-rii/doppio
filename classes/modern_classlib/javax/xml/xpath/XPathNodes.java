package javax.xml.xpath;

import java.util.Iterator;
import org.w3c.dom.Node;

public interface XPathNodes extends Iterable<Node> {
  Iterator<Node> iterator();
  int size();
  Node get(int index) throws XPathException;
}
