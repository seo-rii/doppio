package javax.xml.catalog;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import javax.xml.XMLConstants;
import javax.xml.catalog.CatalogFeatures.Feature;
import javax.xml.catalog.CatalogResolver.NotFoundAction;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.xml.sax.SAXException;

/** Each catalog performs a single-document lookup. A resolver can then
 * continue through nextCatalog entries. Delegate groups are consulted at
 * the longest matching prefix, after exact, rewrite and suffix rules. */
final class LocalCatalog implements Catalog {
  private static final String NS = "urn:oasis:names:tc:entity:xmlns:xml:catalog";
  private final CatalogFeatures features;
  private final List<Rule> rules = new ArrayList<>();
  private final List<Link> next = new ArrayList<>();
  private final Set<URI> ancestors;
  private boolean defer;
  NotFoundAction action;

  LocalCatalog(CatalogFeatures features, URI[] paths) {
    this(features, paths, new HashSet<URI>());
  }

  private LocalCatalog(CatalogFeatures features, URI[] paths, Set<URI> ancestors) {
    this.features = features;
    this.ancestors = new HashSet<>(ancestors);
    this.action = NotFoundAction.getType(features.get(Feature.RESOLVE));
    this.defer = Boolean.parseBoolean(features.get(Feature.DEFER));
    boolean opened = false;
    for (URI path : paths) {
      URI uri = validate(path);
      if (!opened) {
        if (!new File(uri).isFile()) continue;
        if (!this.ancestors.add(uri)) throw new CatalogException("Circular catalog " + uri);
        read(uri);
        opened = true;
      } else link(uri, true);
    }
  }

  private static URI validate(URI uri) {
    if (!uri.isAbsolute()) throw new IllegalArgumentException("Relative catalog " + uri);
    if (!"file".equalsIgnoreCase(uri.getScheme()) || uri.getAuthority() != null) {
      throw new CatalogException("Only local catalog files are supported: " + uri);
    }
    try {
      return new File(uri).getCanonicalFile().toURI();
    } catch (IOException e) { throw new CatalogException("Invalid catalog " + uri, e); }
  }

  private void read(URI uri) {
    try (FileInputStream bytes = new FileInputStream(new File(uri))) {
      DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
      factory.setNamespaceAware(true);
      factory.setExpandEntityReferences(false);
      factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
      Element root = factory.newDocumentBuilder().parse(bytes).getDocumentElement();
      if (!NS.equals(root.getNamespaceURI()) || !"catalog".equals(root.getLocalName())) {
        throw new CatalogException("Invalid catalog root in " + uri);
      }
      if (root.hasAttribute("defer")) defer = Boolean.parseBoolean(Feature.DEFER.validate(root.getAttribute("defer")));
      if (root.hasAttribute("resolve")) action = NotFoundAction.getType(root.getAttribute("resolve"));
      group(root, uri, features.get(Feature.PREFER));
    } catch (IOException | ParserConfigurationException | SAXException | IllegalArgumentException e) {
      throw new CatalogException("Cannot read " + uri, e);
    }
  }

  private final class Link {
    private final URI path;
    private LocalCatalog value;
    Link(URI path) { this.path = path; }
    synchronized LocalCatalog load() {
      if (value == null) value = new LocalCatalog(features, new URI[] {path}, ancestors);
      return value;
    }
  }

  private Link link(URI uri, boolean alternate) {
    Link link = new Link(validate(uri));
    if (alternate) next.add(link);
    if (!defer) link.load();
    return link;
  }

  private static final class Rule {
    final String kind, key, value;
    final boolean publicFirst;
    final Link delegate;
    Rule(String kind, String key, String value, String prefer, Link delegate) {
      this.kind = kind;
      this.key = key;
      this.value = value;
      this.publicFirst = "public".equals(prefer);
      this.delegate = delegate;
    }
  }

  static String publicId(String value) {
    if (value == null) return null;
    if (value.regionMatches(true, 0, "urn:publicid:", 0, 13)) {
      String escaped = value.substring(13).replace(":", "//").replace(";", "::");
      try { value = URLDecoder.decode(escaped, "UTF-8"); }
      catch (java.io.UnsupportedEncodingException e) { throw new AssertionError(e); }
    }
    return value.trim().replaceAll("[ \\t\\n\\r]+", " ");
  }

  private static String required(Element element, String name) {
    if (!element.hasAttribute(name)) throw new CatalogException("Missing " + name + " on " + element.getTagName());
    return element.getAttribute(name);
  }

  private static URI resolve(URI base, String path) {
    return base.resolve(path.replace(" ", "%20")).normalize();
  }

  private static URI base(URI inherited, Element element) {
    String relative = element.getAttributeNS(XMLConstants.XML_NS_URI, "base");
    return relative.isEmpty() ? inherited : resolve(inherited, relative);
  }

  private void group(Element parent, URI inherited, String prefer) {
    URI root = base(inherited, parent);
    if (parent.hasAttribute("prefer")) prefer = Feature.PREFER.validate(parent.getAttribute("prefer"));
    for (Node n = parent.getFirstChild(); n != null; n = n.getNextSibling()) {
      if (!(n instanceof Element) || !NS.equals(n.getNamespaceURI())) continue;
      Element e = (Element) n;
      URI here = base(root, e);
      String kind = e.getLocalName(), key, target = "uri";
      switch (kind) {
        case "group": group(e, root, prefer); continue;
        case "nextCatalog": link(resolve(here, required(e, "catalog")), true); continue;
        case "public": key = "publicId"; break;
        case "system": key = "systemId"; break;
        case "uri": key = "name"; break;
        case "systemSuffix": key = "systemIdSuffix"; break;
        case "uriSuffix": key = "uriSuffix"; break;
        case "rewriteSystem": key = "systemIdStartString"; target = "rewritePrefix"; break;
        case "rewriteURI": key = "uriStartString"; target = "rewritePrefix"; break;
        case "delegatePublic": key = "publicIdStartString"; target = "catalog"; break;
        case "delegateSystem": key = "systemIdStartString"; target = "catalog"; break;
        case "delegateURI": key = "uriStartString"; target = "catalog"; break;
        default: continue;
      }
      String match = required(e, key);
      match = key.startsWith("public") ? publicId(match) : match.replace(" ", "%20");
      URI value = resolve(here, required(e, target));
      rules.add(new Rule(kind, match, value.toASCIIString(), prefer, target.equals("catalog") ? link(value, false) : null));
    }
  }

  public String matchSystem(String id) { return match("system", id, false); }
  public String matchPublic(String id) { return match("public", id, false); }
  public String matchURI(String id) { return match("uri", id, false); }

  String match(String kind, String id, boolean hasSystem) {
    if (id == null) return null;
    String tag = kind.equals("uri") ? "URI" : kind.equals("public") ? "Public" : "System";
    Rule rewrite = null, suffix = null;
    int longest = -1;
    for (Rule rule : rules) {
      if (kind.equals("public") && hasSystem && !rule.publicFirst) continue;
      if (rule.kind.equals(kind) && id.equals(rule.key)) return rule.value;
      if (rule.kind.equals("rewrite" + tag) && id.startsWith(rule.key) &&
          (rewrite == null || rewrite.key.length() < rule.key.length())) rewrite = rule;
      if (rule.kind.equals(kind + "Suffix") && id.endsWith(rule.key) &&
          (suffix == null || suffix.key.length() < rule.key.length())) suffix = rule;
      if (rule.kind.equals("delegate" + tag) && id.startsWith(rule.key)) longest = Math.max(longest, rule.key.length());
    }
    if (rewrite != null) return rewrite.value + id.substring(rewrite.key.length());
    if (suffix != null) return suffix.value;
    if (longest >= 0) {
      for (Rule rule : rules) {
        if (!rule.kind.equals("delegate" + tag) || rule.key.length() != longest || !id.startsWith(rule.key)) continue;
        if (kind.equals("public") && hasSystem && !rule.publicFirst) continue;
        String result = rule.delegate.load().match(kind, id, hasSystem);
        if (result != null) return result;
      }
    }
    return null;
  }

  public Stream<Catalog> catalogs() {
    return next.stream().map(link -> (Catalog) link.load());
  }
}
