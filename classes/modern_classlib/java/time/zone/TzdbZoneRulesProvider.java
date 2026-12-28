package java.time.zone;

import java.io.*;
import java.util.*;

/** Reads the pinned IANA database distributed with the modern class library. */
final class TzdbZoneRulesProvider extends ZoneRulesProvider {
  private final String version;
  private final Map<String, Integer> regions = new HashMap<>();
  private final byte[][] encoded;
  private final ZoneRules[] rules;

  TzdbZoneRulesProvider() {
    try (DataInputStream in = new DataInputStream(Objects.requireNonNull(
        TzdbZoneRulesProvider.class.getResourceAsStream("tzdb.dat"), "Missing zone database"))) {
      // The generator requires one identical database in the two JDKs.
      if (in.readUnsignedByte() != 1 || !"TZDB".equals(in.readUTF()) || in.readUnsignedShort() != 1)
        throw new StreamCorruptedException("Expected a single-version TZDB file");
      version = in.readUTF();
      String[] ids = new String[in.readUnsignedShort()];
      for (int i = 0; i < ids.length; i++) ids[i] = in.readUTF();
      encoded = new byte[in.readUnsignedShort()][];
      rules = new ZoneRules[encoded.length];
      for (int i = 0; i < encoded.length; i++) {
        encoded[i] = new byte[in.readUnsignedShort()];
        in.readFully(encoded[i]);
      }
      for (int i = in.readUnsignedShort(); i > 0; i--) {
        int id = in.readUnsignedShort(), rule = in.readUnsignedShort();
        if (id >= ids.length || rule >= encoded.length || regions.put(ids[id],rule) != null)
          throw new StreamCorruptedException("Invalid TZDB region");
      }
    } catch (IOException e) {
      throw new ZoneRulesException("Cannot load TZDB",e);
    }
  }

  protected Set<String> provideZoneIds() {
    return new HashSet<>(regions.keySet());
  }

  protected synchronized ZoneRules provideRules(String zoneId, boolean forCaching) {
    Integer index = regions.get(zoneId);
    if (index == null) throw new ZoneRulesException("Unknown time-zone ID: " + zoneId);
    if (rules[index] == null) {
      try (DataInputStream in = new DataInputStream(new ByteArrayInputStream(encoded[index]))) {
        // Reuse the retained java.time serialization delegate, including recurring transitions.
        rules[index] = (ZoneRules)Ser.read(in);
        encoded[index] = null;
      } catch (IOException | ClassNotFoundException e) {
        throw new ZoneRulesException("Invalid TZDB rules for " + zoneId,e);
      }
    }
    return rules[index];
  }

  protected NavigableMap<String,ZoneRules> provideVersions(String zoneId) {
    NavigableMap<String,ZoneRules> result = new TreeMap<>();
    result.put(version,provideRules(zoneId,false));
    return result;
  }

  public String toString() { return "TZDB[" + version + "]"; }
}
