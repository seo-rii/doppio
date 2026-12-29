#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
artifact="$repo_root/build/modern-bootstrap-overlay/modern-bootstrap.jar"
artifact_hash_file="$repo_root/build/modern-bootstrap-overlay/artifact.sha256"
grunt="$repo_root/node_modules/.bin/grunt"

DOPPIO_FORCE_MODERN_BOOTSTRAP_OVERLAY=1 \
  "$grunt" --stack find_native_java generate_modern_bootstrap_overlay \
  --grunt-ignore-compile-errors
first_hash="$(sha256sum "$artifact" | awk '{print $1}')"
DOPPIO_FORCE_MODERN_BOOTSTRAP_OVERLAY=1 \
  "$grunt" --stack find_native_java generate_modern_bootstrap_overlay \
  --grunt-ignore-compile-errors
second_hash="$(sha256sum "$artifact" | awk '{print $1}')"

if [ "$first_hash" != "$second_hash" ]; then
  echo "Compiler bootstrap overlay is not deterministic: $first_hash != $second_hash" >&2
  exit 1
fi
stored_hash="$(tr -d '\r\n' < "$artifact_hash_file")"
if [ "$stored_hash" != "$second_hash" ]; then
  echo "Stored compiler bootstrap overlay hash does not match the artifact." >&2
  exit 1
fi

entries_output="$(jar tf "$artifact")"
mapfile -t entries <<<"$entries_output"
if [ "${#entries[@]}" -ne 379 ]; then
  echo "Expected 379 compiler bootstrap classes, found ${#entries[@]}." >&2
  exit 1
fi
for entry in "${entries[@]}"; do
  if [[ ! "$entry" =~ ^[A-Za-z0-9_$/]+\.class$ ]]; then
    echo "Unexpected compiler bootstrap overlay entry: $entry" >&2
    exit 1
  fi
done
for required_entry in \
    'java/nio/channels/FileChannel$MapMode.class' \
    java/util/ArrayDeque.class \
    java/util/ArrayList.class \
    java/util/HashMap.class \
    java/util/HashSet.class \
    java/util/Hashtable.class \
    java/util/IdentityHashMap.class \
    java/util/PriorityQueue.class \
    java/util/concurrent/CopyOnWriteArrayList.class \
    java/net/URLClassLoader.class \
    java/security/SecureClassLoader.class \
    java/lang/reflect/Member.class \
    java/lang/reflect/Parameter.class \
    java/io/Console.class \
    java/io/InvalidClassException.class \
    java/io/InvalidObjectException.class \
    java/io/ObjectInputStream.class \
    java/io/ObjectStreamConstants.class \
    java/io/ObjectStreamException.class \
    java/io/ByteArrayOutputStream.class \
    java/io/OutputStreamWriter.class \
    java/io/PrintStream.class \
    java/io/PrintWriter.class \
    java/lang/AbstractStringBuilder.class \
    'java/lang/Character$UnicodeBlock.class' \
    'java/lang/Character$UnicodeScript.class' \
    java/lang/Thread.class \
    java/lang/Runtime.class \
    java/lang/Boolean.class \
    java/lang/Enum.class \
    'java/lang/Enum$EnumDesc.class' \
    java/lang/String.class \
    java/lang/StringBuffer.class \
    java/lang/StringBuilder.class \
    java/lang/invoke/MethodHandle.class \
    java/lang/invoke/MethodHandles.class \
    java/lang/invoke/MethodType.class \
    'java/lang/invoke/MethodHandles$Lookup.class' \
    'java/lang/invoke/MethodHandles$Lookup$ClassOption.class' \
    java/lang/reflect/Field.class \
    java/sql/Connection.class \
    java/sql/DatabaseMetaData.class \
    java/sql/DriverManager.class \
    java/sql/Statement.class \
    javax/sql/CommonDataSource.class \
    javax/sql/ConnectionPoolDataSource.class \
    javax/sql/DataSource.class \
    javax/sql/XADataSource.class \
    com/sun/org/apache/xerces/internal/dom/ElementImpl.class \
    javax/xml/datatype/DatatypeFactory.class \
    javax/xml/parsers/DocumentBuilderFactory.class \
    javax/xml/parsers/SAXParserFactory.class \
    javax/xml/stream/XMLEventFactory.class \
    javax/xml/stream/XMLInputFactory.class \
    javax/xml/stream/XMLOutputFactory.class \
    javax/xml/transform/Source.class \
    javax/xml/transform/TransformerFactory.class \
    javax/xml/transform/dom/DOMSource.class \
    javax/xml/transform/sax/SAXSource.class \
    javax/xml/transform/stax/StAXSource.class \
    javax/xml/transform/stream/StreamSource.class \
    javax/xml/validation/SchemaFactory.class \
    org/xml/sax/ContentHandler.class \
    org/xml/sax/InputSource.class \
    java/time/Clock.class \
    java/time/Duration.class \
    java/time/Instant.class \
    java/time/LocalDate.class \
    java/time/LocalTime.class \
    java/time/OffsetTime.class \
    java/time/chrono/Chronology.class \
    java/time/chrono/IsoChronology.class \
    java/time/chrono/JapaneseChronology.class \
    java/time/chrono/JapaneseEra.class \
    sun/nio/cs/StreamEncoder.class \
    sun/util/calendar/LocalGregorianCalendar.class \
    java/time/chrono/MinguoChronology.class \
    java/time/chrono/ThaiBuddhistChronology.class \
    java/util/Collections.class \
    java/util/Formatter.class \
    java/util/LinkedHashMap.class \
    java/util/LinkedHashSet.class \
    java/util/Locale.class \
    'java/util/Locale$IsoCountryCode.class' \
    sun/util/locale/BaseLocale.class \
    java/util/LinkedList.class \
    'java/util/ServiceLoader$Provider.class' \
    java/util/ServiceLoader.class \
    java/util/concurrent/ExecutorService.class \
    java/util/concurrent/Executors.class \
    java/util/Random.class \
    java/util/SplittableRandom.class \
    java/util/concurrent/ThreadLocalRandom.class \
    java/util/concurrent/TimeUnit.class \
    java/util/regex/Matcher.class \
    java/util/regex/Pattern.class; do
  required_found=false
  for entry in "${entries[@]}"; do
    if [ "$entry" = "$required_entry" ]; then
      required_found=true
      break
    fi
  done
  if [ "$required_found" != true ]; then
    echo "Missing compiler bootstrap overlay entry: $required_entry" >&2
    exit 1
  fi
done

echo "Compiler bootstrap overlay smoke passed: $second_hash"
