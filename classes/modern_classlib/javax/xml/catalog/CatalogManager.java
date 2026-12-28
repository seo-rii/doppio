package javax.xml.catalog;

import java.net.URI;
import java.util.Objects;

public final class CatalogManager {
  private CatalogManager() {}

  public static Catalog catalog(CatalogFeatures features, URI... uris) {
    Objects.requireNonNull(features);
    URI[] paths = uris == null ? new URI[0] : uris.clone();
    if (paths.length == 0 && features.get(CatalogFeatures.Feature.FILES) != null) {
      String[] files = features.get(CatalogFeatures.Feature.FILES).split(";");
      paths = new URI[files.length];
      for (int i = 0; i < paths.length; ++i) paths[i] = URI.create(files[i].trim());
    }
    return new LocalCatalog(features, paths);
  }

  public static CatalogResolver catalogResolver(CatalogFeatures features, URI... paths) {
    return catalogResolver(catalog(features, paths));
  }

  public static CatalogResolver catalogResolver(Catalog catalog) {
    return catalogResolver(catalog, catalog instanceof LocalCatalog
        ? ((LocalCatalog) catalog).action : CatalogResolver.NotFoundAction.STRICT);
  }

  public static CatalogResolver catalogResolver(Catalog catalog, CatalogResolver.NotFoundAction action) {
    return new LocalResolver(Objects.requireNonNull(catalog), Objects.requireNonNull(action));
  }
}
