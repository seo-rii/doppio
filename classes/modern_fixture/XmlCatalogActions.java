package classes.modern_test;

import javax.xml.catalog.*;
import javax.xml.catalog.CatalogResolver.NotFoundAction;

public final class XmlCatalogActions {
  public static void main(String[] args) throws Exception {
    Catalog catalog = CatalogManager.catalog(CatalogFeatures.defaults());
    for (NotFoundAction action : NotFoundAction.values()) {
      if (NotFoundAction.getType(action.toString()) != action) throw new AssertionError();
    }
    try { NotFoundAction.getType("IGNORE"); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    if (CatalogManager.catalogResolver(catalog, NotFoundAction.CONTINUE).resolveEntity(null, "missing") != null) {
      throw new AssertionError();
    }
    var result = CatalogManager.catalogResolver(catalog, NotFoundAction.IGNORE).resolveEntity(null, "missing");
    if (result.getCharacterStream().read() != -1) throw new AssertionError();
    try {
      CatalogManager.catalogResolver(catalog, NotFoundAction.STRICT).resolveEntity(null, "missing");
      throw new AssertionError();
    } catch (CatalogException expected) {}
    System.out.println("ACTIONS|explicit|roundtrip|case-sensitive|strict|ignore|continue");
  }
}
