package javax.xml.catalog;

import java.io.InputStream;
import javax.xml.stream.XMLResolver;
import javax.xml.transform.Source;
import javax.xml.transform.URIResolver;
import org.w3c.dom.ls.LSInput;
import org.w3c.dom.ls.LSResourceResolver;
import org.xml.sax.EntityResolver;
import org.xml.sax.InputSource;

public interface CatalogResolver extends EntityResolver, XMLResolver, URIResolver, LSResourceResolver {
  InputSource resolveEntity(String publicId, String systemId);
  Source resolve(String href, String base);
  InputStream resolveEntity(String publicId, String systemId, String base, String namespace);
  LSInput resolveResource(String type, String namespace, String publicId, String systemId, String base);

  enum NotFoundAction {
    CONTINUE { public String toString() { return "continue"; } },
    IGNORE { public String toString() { return "ignore"; } },
    STRICT { public String toString() { return "strict"; } };

    public static NotFoundAction getType(String value) {
      for (NotFoundAction action : values()) if (action.toString().equals(value)) return action;
      throw new IllegalArgumentException("Invalid catalog action: " + value);
    }
  }
}
