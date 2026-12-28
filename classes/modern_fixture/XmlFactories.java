package classes.modern_test;

import java.io.*;
import javax.xml.datatype.DatatypeFactory;
import javax.xml.parsers.*;
import javax.xml.stream.*;
import javax.xml.transform.*;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamSource;
import javax.xml.transform.sax.SAXSource;
import javax.xml.validation.SchemaFactory;
import org.xml.sax.InputSource;
import org.xml.sax.helpers.DefaultHandler;

public final class XmlFactories {
  private static void check(boolean condition) {
    if (!condition) throw new AssertionError();
  }

  public static void main(String[] args) throws Exception {
    DocumentBuilderFactory dom = DocumentBuilderFactory.newDefaultInstance();
    SAXParserFactory sax = SAXParserFactory.newDefaultInstance();
    check(!dom.isNamespaceAware() && !sax.isNamespaceAware());
    check(DocumentBuilderFactory.newDefaultNSInstance().isNamespaceAware() && SAXParserFactory.newDefaultNSInstance().isNamespaceAware());
    check(DocumentBuilderFactory.newNSInstance().isNamespaceAware() && SAXParserFactory.newNSInstance().isNamespaceAware());
    check(DocumentBuilderFactory.newNSInstance(dom.getClass().getName(), null).isNamespaceAware());
    check(SAXParserFactory.newNSInstance(sax.getClass().getName(), null).isNamespaceAware());
    new DefaultHandler().declaration("1.0", "UTF-8", "yes");
    System.out.println("PARSERS|default|namespace-aware|explicit|declaration");

    var document = dom.newDocumentBuilder().newDocument();
    DOMSource source = new DOMSource(document);
    check(source.isEmpty());
    document.appendChild(document.createElement("item")).appendChild(document.createTextNode("ok"));
    check(!source.isEmpty());
    check(new SAXSource().isEmpty() && new InputSource().isEmpty());
    check(!new InputSource("id").isEmpty() && !new StreamSource("id").isEmpty());
    check(new StreamSource(new StringReader("")).isEmpty() && new InputSource(new ByteArrayInputStream(new byte[0])).isEmpty());
    var reader = new StringReader("X");
    Source stream = new StreamSource(reader);
    check(!stream.isEmpty() && reader.read() == 'X');
    System.out.println("SOURCES|DOM|SAX|stream|non-consuming");

    var input = XMLInputFactory.newDefaultFactory().createXMLStreamReader(new StringReader("<r>ok</r>"));
    check(input.nextTag() == XMLStreamConstants.START_ELEMENT && input.getElementText().equals("ok"));
    input.close();
    StringWriter out = new StringWriter();
    var writer = XMLOutputFactory.newDefaultFactory().createXMLStreamWriter(out);
    writer.writeStartElement("r"); writer.writeCharacters("a&b"); writer.writeEndElement(); writer.close();
    check(out.toString().equals("<r>a&amp;b</r>"));
    check(XMLEventFactory.newDefaultFactory().createCharacters("abc").getData().equals("abc"));
    System.out.println("STAX|input|output|escapes|event");

    check(DatatypeFactory.newDefaultInstance().newXMLGregorianCalendar("2024-02-29").getDay() == 29);
    check(SchemaFactory.newDefaultInstance().isSchemaLanguageSupported("http://www.w3.org/2001/XMLSchema"));
    StringWriter transformed = new StringWriter();
    var transform = TransformerFactory.newDefaultInstance().newTransformer();
    transform.setOutputProperty(OutputKeys.OMIT_XML_DECLARATION, "yes");
    transform.transform(source, new javax.xml.transform.stream.StreamResult(transformed));
    check(transformed.toString().equals("<item>ok</item>"));
    System.out.println("FACTORIES|calendar|schema|identity-transform");
  }
}
