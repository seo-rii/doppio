package javax.xml.catalog;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.io.StringReader;
import java.net.URI;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Objects;
import java.util.Set;
import javax.xml.parsers.ParserConfigurationException;
import javax.xml.parsers.SAXParserFactory;
import javax.xml.transform.Source;
import javax.xml.transform.sax.SAXSource;
import org.w3c.dom.ls.LSInput;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.XMLReader;

final class LocalResolver implements CatalogResolver {
  private final Catalog catalog;
  private final NotFoundAction action;

  LocalResolver(Catalog catalog, NotFoundAction action) {
    this.catalog = catalog;
    this.action = action;
  }

  private String find(Catalog current, String publicId, String systemId, Set<Catalog> visited) {
    if (!visited.add(current)) return null;
    String result = systemId == null ? null : current.matchSystem(systemId);
    if (result == null && publicId != null) {
      result = current instanceof LocalCatalog
          ? ((LocalCatalog) current).match("public", publicId, systemId != null)
          : current.matchPublic(publicId);
    }
    if (result == null && systemId != null) result = current.matchURI(systemId);
    if (result == null) {
      Iterator<Catalog> children = current.catalogs().iterator();
      while (result == null && children.hasNext()) result = find(children.next(), publicId, systemId, visited);
    }
    return result;
  }

  private String lookup(String publicId, String systemId) {
    String key = Objects.requireNonNull(systemId).trim().replace(" ", "%20");
    publicId = LocalCatalog.publicId(publicId);
    if (key.regionMatches(true, 0, "urn:publicid:", 0, 13)) {
      if (publicId == null) publicId = LocalCatalog.publicId(key);
      key = null;
    }
    String match = find(catalog, publicId, key, new HashSet<Catalog>());
    if (match == null && action == NotFoundAction.STRICT) throw new CatalogException("No match for " + systemId);
    return match;
  }

  public InputSource resolveEntity(String publicId, String systemId) {
    String match = lookup(publicId, systemId);
    if (match != null) return new InputSource(match);
    return action == NotFoundAction.IGNORE ? new InputSource(new StringReader("")) : null;
  }

  public Source resolve(String href, String base) {
    int fragment = href.indexOf('#');
    String key = fragment < 0 ? href : href.substring(0, fragment);
    String match = lookup(null, key);
    if (match == null && action == NotFoundAction.IGNORE) return new SAXSource(new InputSource(new StringReader("")));
    try {
      if (match == null) {
        URI path = URI.create(key.replace(" ", "%20"));
        if (base != null) path = URI.create(base).resolve(path);
        if (!path.isAbsolute()) throw new CatalogException("Relative URI without base " + key);
        match = path.toASCIIString();
      }
      SAXParserFactory factory = SAXParserFactory.newInstance();
      factory.setNamespaceAware(true);
      XMLReader reader = factory.newSAXParser().getXMLReader();
      reader.setEntityResolver(this);
      return new SAXSource(reader, new InputSource(match));
    } catch (ParserConfigurationException | SAXException | IllegalArgumentException e) {
      throw new CatalogException("Cannot resolve " + href, e);
    }
  }

  public InputStream resolveEntity(String publicId, String systemId, String base, String namespace) {
    String match = lookup(publicId, systemId);
    if (match == null) return null;
    try {
      // FileInputStream neither opens a URL connection nor consults the network.
      return new FileInputStream(new File(URI.create(match)));
    } catch (IOException | IllegalArgumentException e) {
      throw new CatalogException("Cannot open local resource " + match, e);
    }
  }

  public LSInput resolveResource(String type, String namespace, String publicId, String systemId, String base) {
    String match = lookup(publicId, systemId);
    if (match == null) return null;
    Resource result = new Resource();
    result.setSystemId(match);
    return result;
  }

  // Like the JDK catalog's LSInput, this result carries a writable system
  // identifier only. Parsers open that identifier themselves.
  private static final class Resource implements LSInput {
    private String systemId;
    public String getSystemId() { return systemId; }
    public void setSystemId(String value) { systemId = value; }
    public Reader getCharacterStream() { return null; }
    public void setCharacterStream(Reader value) {}
    public InputStream getByteStream() { return null; }
    public void setByteStream(InputStream value) {}
    public String getStringData() { return null; }
    public void setStringData(String value) {}
    public String getPublicId() { return null; }
    public void setPublicId(String value) {}
    public String getBaseURI() { return null; }
    public void setBaseURI(String value) {}
    public String getEncoding() { return null; }
    public void setEncoding(String value) {}
    public boolean getCertifiedText() { return false; }
    public void setCertifiedText(boolean value) {}
  }
}
