package classes.modern_test;

import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.xml.XMLConstants;
import javax.xml.catalog.*;
import javax.xml.catalog.CatalogFeatures.Feature;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.stream.XMLResolver;
import javax.xml.transform.sax.SAXSource;
import org.w3c.dom.ls.LSInput;
import org.xml.sax.InputSource;

public final class XmlCatalog {
  private static final String START = "<catalog xmlns='urn:oasis:names:tc:entity:xmlns:xml:catalog'>";
  private static final String END = "</catalog>";
  private static final File DIR = new File("xml-resources").getAbsoluteFile();

  private static void require(boolean condition) {
    if (!condition) throw new AssertionError();
  }

  private static URI save(String name, String content) throws IOException {
    File path = new File(DIR, name);
    try (OutputStream stream = new FileOutputStream(path)) {
      stream.write(content.getBytes(StandardCharsets.UTF_8));
    }
    return path.toURI();
  }

  private static void same(String uri, String name) {
    require(uri != null && new File(URI.create(uri)).equals(new File(DIR, name)));
  }

  public static void main(String[] args) throws Exception {
    require(DIR.mkdir());
    try {
      URI path = save("main.xml", START +
          "<public publicId='-//Example//DTD Test//EN' uri='public.dtd'/>" +
          "<system systemId='urn:system' uri='local.dtd'/>" +
          "<uri name='urn:source' uri='source.xml'/>" +
          "<rewriteSystem systemIdStartString='urn:books/' rewritePrefix='other/'/>" +
          "<rewriteSystem systemIdStartString='urn:books/one/' rewritePrefix='best/'/>" +
          "<systemSuffix systemIdSuffix='.catalog.dtd' uri='suffix.dtd'/>" +
          "<rewriteURI uriStartString='urn:path/' rewritePrefix='mapped/'/>" +
          "<uriSuffix uriSuffix='.catalog.xml' uri='suffix.xml'/>" +
          "<group xml:base='" + DIR.toURI().resolve("sub/") + "'><uri name='urn:base' uri='nested.xml'/></group>" +
          "<delegateSystem systemIdStartString='urn:plugin:' catalog='delegate.xml'/>" +
          "<nextCatalog catalog='next.xml'/>" + END);
      save("local.dtd", "<!ENTITY shade 'amber'>");
      save("delegate.xml", START + "<system systemId='urn:plugin:dtd' uri='plugin.dtd'/>" + END);
      save("next.xml", START + "<uri name='urn:more' uri='more.xml'/>" + END);
      CatalogFeatures.Builder builder = CatalogFeatures.builder().with(Feature.FILES, path.toString());
      CatalogFeatures features = builder.build();
      builder.with(Feature.RESOLVE, "ignore");
      require(features.get(Feature.RESOLVE).equals("strict") && features.get(Feature.PREFER).equals("public"));
      require(Feature.DEFER.defaultValue().equals("true") && Feature.FILES.defaultValue() == null);
      require(Feature.FILES.getPropertyName().equals("javax.xml.catalog.files"));
      require(XMLConstants.class.getField("USE_CATALOG").get(null).equals(XMLConstants.USE_CATALOG));
      try { builder.with(Feature.FILES, "relative.xml"); throw new AssertionError(); }
      catch (IllegalArgumentException expected) {}
      try { builder.with(Feature.DEFER, "TRUE"); throw new AssertionError(); }
      catch (IllegalArgumentException expected) {}
      System.out.println("FEATURES|snapshot|defaults|validation|constant");

      Catalog catalog = CatalogManager.catalog(features);
      same(catalog.matchSystem("urn:system"), "local.dtd");
      same(catalog.matchPublic("-//Example//DTD Test//EN"), "public.dtd");
      same(catalog.matchURI("urn:source"), "source.xml");
      same(catalog.matchSystem("urn:books/one/title"), "best/title");
      same(catalog.matchURI("urn:path/item"), "mapped/item");
      same(catalog.matchSystem("custom.catalog.dtd"), "suffix.dtd");
      same(catalog.matchURI("custom.catalog.xml"), "suffix.xml");
      same(catalog.matchURI("urn:base"), "sub/nested.xml");
      require(catalog.matchSystem("absent") == null && catalog.matchURI("urn:more") == null);
      System.out.println("CATALOG|exact|public|rewrite|longest|suffix|base");

      CatalogResolver resolver = CatalogManager.catalogResolver(catalog);
      same(resolver.resolveEntity(null, "urn:plugin:dtd").getSystemId(), "plugin.dtd");
      same(resolver.resolve("urn:more", null).getSystemId(), "more.xml");
      same(CatalogManager.catalog(features).catalogs().findFirst().get().matchURI("urn:more"), "more.xml");
      same(resolver.resolveEntity("-//Example//DTD Test//EN", "absent").getSystemId(), "public.dtd");
      same(resolver.resolveEntity(null, "urn:source").getSystemId(), "source.xml");
      require(resolver.resolve("urn:source#part", null) instanceof SAXSource);
      same(resolver.resolve("urn:source#part", null).getSystemId(), "source.xml");
      System.out.println("RESOLVE|delegate|next|public|uri|fragment");

      LSInput resolved = resolver.resolveResource(null, null, null, "urn:system", null);
      same(resolved.getSystemId(), "local.dtd");
      resolved.setStringData("read"); resolved.setEncoding("UTF-8"); resolved.setCertifiedText(true);
      require(resolved.getStringData() == null && resolved.getEncoding() == null && !resolved.getCertifiedText());
      resolved.setSystemId("updated");
      require("updated".equals(resolved.getSystemId()));
      try (InputStream input = (InputStream) ((XMLResolver) resolver).resolveEntity(null, "urn:system", null, null)) {
        require(input.read() == '<' && input.read() == '!');
      }
      var parser = DocumentBuilderFactory.newInstance().newDocumentBuilder();
      parser.setEntityResolver(resolver);
      String document = "<!DOCTYPE r SYSTEM 'urn:system'><r>&shade;</r>";
      String text = parser.parse(new InputSource(new StringReader(document))).getDocumentElement().getTextContent();
      require(text.equals("amber"));
      System.out.println("OFFLINE|LS|StAX|SAX|parsed=" + text);

      try { resolver.resolveEntity(null, "missing"); throw new AssertionError(); }
      catch (CatalogException expected) {}
      try { resolver.resolve("missing", path.toString()); throw new AssertionError(); }
      catch (CatalogException expected) {}
      try { resolver.resolveEntity("public", null); throw new AssertionError(); }
      catch (NullPointerException expected) {}
      CatalogResolver ignore = CatalogManager.catalogResolver(CatalogFeatures.builder().with(Feature.RESOLVE, "ignore").build(), path);
      require(ignore.resolveEntity(null, "missing").getCharacterStream().read() == -1);
      require(ignore.resolveResource(null, null, null, "missing", null) == null);
      CatalogResolver pass = CatalogManager.catalogResolver(CatalogFeatures.builder().with(Feature.RESOLVE, "continue").build(), path);
      require(pass.resolveEntity(null, "missing") == null);
      same(pass.resolve("missing", path.toString()).getSystemId(), "missing");
      System.out.println("MISSING|strict|ignore|continue|null-system");
    } finally {
      for (String name : List.of("main.xml", "delegate.xml", "next.xml", "local.dtd")) new File(DIR, name).delete();
      DIR.delete();
    }
  }
}
