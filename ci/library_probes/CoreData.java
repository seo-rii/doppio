package classes.modern_test;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.MalformedInputException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.text.NumberFormat;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.Arrays;
import java.util.Locale;
import java.util.Random;

/** E3. Original public Java calls. No process-default locale, zone or wall clock. */
public final class CoreData {
    private static void require(boolean ok, String detail) {
        if (!ok) throw new AssertionError(detail);
    }

    @FunctionalInterface private interface Operation { void invoke() throws Exception; }

    private static void rejects(Class<? extends Exception> expected, Operation operation) throws Exception {
        try { operation.invoke(); }
        catch (Exception failure) {
            if (failure.getClass() == expected) return;
            throw failure;
        }
        throw new AssertionError("missing " + expected.getName());
    }

    private static void math() throws Exception {
        long product = Math.multiplyFull(Integer.MIN_VALUE, Integer.MAX_VALUE);
        require(product == -4611686016279904256L, "multiplyFull");
        require(Math.multiplyHigh(Long.MIN_VALUE, 3L) == -2L, "signed high word");
        require(Math.unsignedMultiplyHigh(-1L, -1L) == -2L, "unsigned high word");
        require(Math.clamp(Long.MAX_VALUE, -4, 9) == 9 && Math.clamp(Long.MIN_VALUE, -4L, 9L) == -4L,
                "integer clamp");
        require(Double.doubleToRawLongBits(Math.clamp(-0.0, -1.0, 1.0)) == Long.MIN_VALUE, "signed zero");
        require(Double.isNaN(Math.clamp(Double.NaN, 1.0, 2.0)), "NaN");
        rejects(IllegalArgumentException.class, () -> Math.clamp(0.0, +0.0, -0.0));
        require(Math.floorDiv(-17L, 5) == -4L && Math.floorMod(-17L, 5) == 3, "negative floor");
        require(Math.floorDivExact(17, -5) == -4 && Math.floorMod(17, -5) == -3, "negative divisor");
        rejects(ArithmeticException.class, () -> Math.floorDivExact(Long.MIN_VALUE, -1L));
        System.out.println("MATH|full=" + product + "|high=-2,-2|clamp=9,-4,-0,NaN|floor=-4,3,-4,-3|errors=2");
    }

    private static void time() throws Exception {
        Instant input = Instant.ofEpochSecond(1709251199L, 123456789);
        ZoneOffset plus = ZoneOffset.ofHoursMinutes(5, 30);
        OffsetDateTime local = input.atOffset(plus);
        require(local.toInstant().equals(input), "offset conversion");
        require(local.toLocalDate().equals(LocalDate.of(2024, 3, 1)), "day rollover");
        DateTimeFormatter format = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss.SSSSSSSSS XXX", Locale.ROOT);
        String value = format.format(local);
        require(value.equals("2024-03-01 05:29:59.123456789 +05:30"), "offset format");
        require(OffsetDateTime.parse(value, format).equals(local), "parse roundtrip");
        Clock fixed = Clock.fixed(input, ZoneOffset.UTC);
        LocalDate utc = LocalDate.now(fixed);
        require(utc.equals(LocalDate.of(2024, 2, 29)) && utc.plusDays(1).equals(local.toLocalDate()), "leap day");
        rejects(DateTimeException.class, () -> LocalDate.of(2023, 2, 29));
        System.out.println("TIME|utc=" + utc + "|offset=" + value + "|invalid=rejected");
    }

    private static void locale() throws Exception {
        NumberFormat us = NumberFormat.getNumberInstance(Locale.US);
        NumberFormat de = NumberFormat.getNumberInstance(Locale.GERMANY);
        String left = us.format(12345.5), right = de.format(12345.5);
        require(left.equals("12,345.5") && right.equals("12.345,5"), "number separators");
        require(us.parse(left).doubleValue() == 12345.5 && de.parse(right).doubleValue() == 12345.5, "number parsing");
        Locale tr = Locale.forLanguageTag("tr-TR");
        require("I".toLowerCase(tr).equals("\u0131") && "I".toLowerCase(Locale.ROOT).equals("i"), "locale case");
        System.out.println("LOCALE|us=" + left + "|de=" + right + "|turkish=0131|root=0069");
    }

    private static void utf() throws Exception {
        String text = "A\u20ac\ud83d\ude80\0";
        byte[] bytes = {65, -30, -126, -84, -16, -97, -102, -128, 0};
        require(Arrays.equals(text.getBytes(StandardCharsets.UTF_8), bytes), "UTF-8 encoding");
        require(new String(bytes, StandardCharsets.UTF_8).equals(text), "UTF-8 decoding");
        require(text.length() == 5 && text.codePointCount(0, 5) == 4 && text.codePointAt(2) == 0x1f680,
                "supplementary code point");
        require(text.offsetByCodePoints(0, 3) == 4 && text.codePointBefore(4) == 0x1f680, "surrogate offset");
        rejects(MalformedInputException.class, () ->
                StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(new byte[] {-16, -97})));
        rejects(MalformedInputException.class, () ->
                StandardCharsets.UTF_8.newEncoder().encode(CharBuffer.wrap("\ud83d")));
        System.out.println("UTF|bytes=9|units=5|points=4|supplementary=1f680|malformed=2");
    }

    // Record real data-version differences. The oracle is indexed by compiler/runtime release.
    private static void unicode() {
        StringBuilder result = new StringBuilder("UNICODE");
        for (int point : new int[] {0x1f680, 0x1f9d0, 0x1fae8, 0x1fae9, 0x1faea}) {
            boolean assigned = Character.isDefined(point);
            require(assigned == (Character.getType(point) != Character.UNASSIGNED), "inconsistent category");
            result.append('|').append(Integer.toHexString(point)).append('=').append(assigned ? 1 : 0);
        }
        System.out.println(result);
    }

    private static void random() throws Exception {
        Random source = new Random(0L);
        int[] vector = {-1155484576, -723955400, 1033096058, -1690734402, -1557280266};
        for (int expected : vector) require(source.nextInt() == expected, "seeded nextInt");
        Random bounded = new Random(123456789L);
        int mask = 0;
        for (int i = 0; i < 64; i++) {
            int value = bounded.nextInt(7);
            require(0 <= value && value < 7, "exclusive bound");
            mask |= 1 << value;
        }
        require(mask == 127 && bounded.nextInt(1) == 0, "fixed sample coverage");
        rejects(IllegalArgumentException.class, () -> bounded.nextInt(0));
        rejects(IllegalArgumentException.class, () -> bounded.nextInt(-1));
        System.out.println("RANDOM|seed=0|vector=" + Arrays.toString(vector) + "|bounded=64|mask=" + mask + "|errors=2");
    }

    private static void secure() {
        SecureRandom source = new SecureRandom();
        byte[] sample = new byte[8];
        source.nextBytes(sample);
        require(sample.length == 8, "buffer length");
        System.out.println("SECURE|constructed=true|requested=" + sample.length + "|returned=true");
    }

    private static void serialization() throws Exception {
        LocalDate day = LocalDate.of(2024, 2, 29);
        Duration interval = Duration.ofNanos(-1);
        Object[] original = {day, interval, day, "A\ud83d\ude80\0", null};
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ObjectOutputStream out = new ObjectOutputStream(bytes)) { out.writeObject(original); }
        // Read only this invocation's own in-memory value. No external serialized input.
        try (ObjectInputStream in = new ObjectInputStream(new ByteArrayInputStream(bytes.toByteArray()))) {
            Object[] copy = (Object[]) in.readObject();
            require(copy != original && Arrays.equals(copy, original), "value roundtrip");
            require(copy[0] == copy[2] && copy[4] == null, "alias and null");
            require(in.read() == -1, "trailing data");
        }
        System.out.println("SERIAL|date=leap|duration=-1ns|alias=preserved|utf=true|null=true");
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("one group required");
        switch (args[0]) {
            case "math": math(); break;
            case "time": time(); break;
            case "locale": locale(); break;
            case "utf": utf(); break;
            case "unicode": unicode(); break;
            case "random": random(); break;
            case "secure": secure(); break;
            case "serialization": serialization(); break;
            default: throw new IllegalArgumentException(args[0]);
        }
    }
}
