package javax.xml.catalog;

import java.util.stream.Stream;

public interface Catalog {
  String matchSystem(String systemId);
  String matchPublic(String publicId);
  String matchURI(String uri);
  Stream<Catalog> catalogs();
}
