package classes.modern_test;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.channels.spi.SelectorProvider;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static java.nio.channels.SelectionKey.*;

public final class NioPipes {
    static final int WAIT = 5000;

    interface Action { void run() throws Exception; }

    static void check(boolean condition, String context) {
        if (!condition) throw new AssertionError(context);
    }

    static void expect(Class<? extends Throwable> type, Action action) throws Exception {
        try {
            action.run();
            throw new AssertionError("Missing " + type.getName());
        } catch (Exception error) {
            if (error.getClass() != type) throw error;
        }
    }

    static ByteBuffer bytes(int... values) {
        var b = ByteBuffer.allocate(values.length);
        for (int value : values) b.put((byte) value);
        return b.flip();
    }

    static void vectors() throws Exception {
        Pipe pipe = Pipe.open();
        try (var r = pipe.source(); var w = pipe.sink()) {
            check(r == pipe.source() && w == pipe.sink() && r.isBlocking() && w.isBlocking(), "initial state");
            check(r.provider() == SelectorProvider.provider() && r.provider() == w.provider(), "provider");
            check(r.validOps() == OP_READ && w.validOps() == OP_WRITE, "valid operations");
            expect(IndexOutOfBoundsException.class, () -> w.write(new ByteBuffer[0], -1, 1));
            expect(IndexOutOfBoundsException.class, () -> r.read(new ByteBuffer[0], 0, 1));
            expect(NullPointerException.class, () -> r.read((ByteBuffer) null));
            expect(NullPointerException.class, () -> w.write((ByteBuffer[]) null));
            check(r.read(bytes()) == 0 && r.read(new ByteBuffer[0]) == 0 && w.write(bytes()) == 0, "zero length");
            var first = bytes(9, 0, 127, 9).position(1).limit(3).asReadOnlyBuffer();
            var last = ByteBuffer.allocateDirect(4).put((byte) -128).put((byte) -1).put((byte) 4).flip();
            var empty = bytes();
            var parts = new ByteBuffer[]{null, first, empty, last, null};
            check(w.write(parts, 1, 3) == 5 && first.position() == 3 && last.position() == 3, "gather");
            check(w.write(bytes(5, 6, 7)) == 3, "append");
            var direct = ByteBuffer.allocateDirect(5).position(2).limit(4);
            expect(IllegalArgumentException.class, () -> r.read(direct.asReadOnlyBuffer()));
            expect(IllegalArgumentException.class, () -> r.read(new ByteBuffer[]{direct, empty.asReadOnlyBuffer()}));
            check(direct.position() == 2, "reject before transfer");
            byte[] backing = {8, 8, 8, 8, 8, 8, 8};
            var heap = ByteBuffer.wrap(backing, 1, 5).slice().position(1);
            check(r.read(new ByteBuffer[]{null, empty, direct, heap, null}, 1, 3) == 6
                && direct.position() == 4 && direct.get(2) == 0 && direct.get(3) == 127
                && heap.position() == 5 && Arrays.equals(backing, new byte[]{8, 8, -128, -1, 4, 5, 8}), "scatter");
            check(r.read(direct.clear()) == 2 && direct.flip().equals(bytes(6, 7)), "stream boundaries");
            var repeated = bytes(42, 43);
            check(w.write(new ByteBuffer[]{repeated, repeated}) == 4 && repeated.position() == 2, "repeat source");
            check(r.read(direct.clear()) == 4 && direct.flip().equals(bytes(42, 43, 42, 43)), "repeat bytes");
        }
        System.out.println("pipe|provider|slices|direct|scatter|gather|positions");
    }

    static void selectors() throws Exception {
        Pipe pipe = SelectorProvider.provider().openPipe();
        try (var r = pipe.source(); var w = pipe.sink(); var s = Selector.open()) {
            expect(IllegalBlockingModeException.class, () -> r.register(s, OP_READ));
            r.configureBlocking(false);
            w.configureBlocking(false);
            expect(IllegalArgumentException.class, () -> r.register(s, OP_WRITE));
            var read = r.register(s, OP_READ);
            var write = w.register(s, OP_WRITE);
            expect(IllegalBlockingModeException.class, () -> w.configureBlocking(true));
            var dst = bytes(0, 0, 0);
            check(s.selectNow() == 1 && write.isWritable() && !read.isReadable(), "empty pipe");
            check(r.read(dst) == 0 && dst.position() == 0, "empty read");
            write.interestOps(0);
            s.selectedKeys().clear();
            check(s.selectNow() == 0, "disarmed");
            check(w.write(bytes(7, 8)) == 2 && s.select(WAIT) == 1 && read.isReadable(), "read readiness");
            s.selectedKeys().clear();
            w.close();
            check(!write.isValid() && s.select(WAIT) == 1 && s.keys().size() == 1, "writer closed");
            check(r.read(dst) == 2 && dst.flip().equals(bytes(7, 8)), "drain after close");
            s.selectedKeys().clear();
            check(s.select(WAIT) == 1 && read.isReadable(), "EOF readiness");
            check(r.read(bytes()) == 0 && r.read(dst.clear()) == -1 &&
                r.read(new ByteBuffer[]{dst}) == -1 && r.isOpen(), "persistent EOF");
            r.close();
            check(s.selectNow() == 0 && s.keys().isEmpty() && s.selectedKeys().isEmpty(), "purge closed");
            expect(ClosedChannelException.class, () -> r.read(bytes(1)));
            expect(ClosedChannelException.class, () -> w.write(bytes(1)));
        }
        System.out.println("pipe|nonblocking|selection|drain|eof|close");
    }

    static int fill(Pipe.SinkChannel w) throws Exception {
        w.configureBlocking(false);
        ByteBuffer src = ByteBuffer.allocate(1048576);
        src.put(0, (byte) 100);
        int accepted = w.write(src);
        check(accepted > 0 && accepted < src.capacity() && src.position() == accepted, "partial write");
        check(w.write(src) == 0 && src.position() == accepted, "full pipe");
        return accepted;
    }

    static void pressure() throws Exception {
        var pipe = Pipe.open();
        try (var r = pipe.source(); var w = pipe.sink(); var s = Selector.open()) {
            int accepted = fill(w);
            r.configureBlocking(false);
            var key = w.register(s, OP_WRITE);
            check(s.selectNow() == 0, "full sink");
            ByteBuffer dst = ByteBuffer.allocate(accepted + 1);
            check(r.read(dst) == accepted && dst.get(0) == 100 && r.read(dst) == 0, "drain pipe");
            check(s.select(WAIT) == 1 && key.isWritable(), "write readiness after drain");
            s.selectedKeys().clear();
            r.close();
            check(s.select(WAIT) == 1 && key.isWritable(), "broken pipe readiness");
            var unsent = bytes(5, 6);
            expect(IOException.class, () -> w.write(unsent));
            check(unsent.position() == 0 && w.isOpen() && w.write(bytes()) == 0, "broken pipe");
        }
        System.out.println("pipe|backpressure|resume|broken");
    }

    static void streaming() throws Exception {
        var pipe = Pipe.open();
        try (var r = pipe.source(); var w = pipe.sink(); var s = Selector.open()) {
            r.configureBlocking(false);
            r.register(s, OP_READ);
            byte[] bytes = new byte[196617];
            for (int i = 0; i < bytes.length; i += 1021) bytes[i] = (byte) (i + 1);
            var result = new AtomicReference<Throwable>();
            var thread = new Thread(() -> {
                try {
                    Thread.sleep(75);
                    var data = ByteBuffer.wrap(bytes);
                    while (data.hasRemaining()) check(w.write(data) > 0, "blocking write");
                    w.close();
                } catch (Throwable error) {
                    result.set(error);
                }
            });
            thread.start();
            var out = ByteBuffer.allocate(bytes.length + 1);
            for (;;) {
                check(s.select(WAIT) == 1, "selector woke for write or EOF");
                s.selectedKeys().clear();
                int count = r.read(out);
                if (count < 0) break;
                check(count > 0, "read progress");
            }
            thread.join(WAIT);
            check(!thread.isAlive() && result.get() == null, "blocking writer");
            check(out.flip().equals(ByteBuffer.wrap(bytes)), "stream larger than pipe");
        }
        System.out.println("pipe|delayed|blocking-write|stream|wake-on-eof");
    }

    static void waitForEnd(boolean reading, String event) throws Exception {
        var pipe = Pipe.open();
        try (var r = pipe.source(); var w = pipe.sink()) {
            if (!reading) {
                fill(w);
                w.configureBlocking(true);
            }
            var started = new CountDownLatch(1);
            var result = new AtomicReference<Object>();
            var thread = new Thread(() -> {
                try {
                    ByteBuffer b = bytes(99);
                    started.countDown();
                    int value = reading ? r.read(b) : w.write(b);
                    result.set(reading && value > 0 ? (int) b.get(0) : value);
                } catch (Exception error) {
                    result.set(error.getClass());
                }
            });
            thread.start();
            check(started.await(WAIT, TimeUnit.MILLISECONDS), "start worker");
            Thread.sleep(75);
            check(thread.isAlive(), "operation blocked");
            Channel end = reading ? r : w;
            Object expected;
            switch (event) {
                case "transfer":
                    if (reading) w.write(bytes(73));
                    else r.read(ByteBuffer.allocate(65536));
                    expected = reading ? 73 : 1;
                    break;
                case "peer":
                    if (reading) w.close();
                    else r.close();
                    expected = reading ? -1 : IOException.class;
                    break;
                case "interrupt":
                    thread.interrupt();
                    expected = ClosedByInterruptException.class;
                    break;
                case "close":
                    end.close();
                    expected = AsynchronousCloseException.class;
                    break;
                default: throw new AssertionError(event);
            }
            thread.join(WAIT);
            check(!thread.isAlive() && expected.equals(result.get()), "reading=" + reading + " " + event
                + " expected " + expected + " got " + result.get());
            check(end.isOpen() == (event.equals("peer") || event.equals("transfer")), "blocked end state");
        }
    }

    static void preInterrupted(boolean reading) throws Exception {
        var pipe = Pipe.open();
        try (var r = pipe.source(); var w = pipe.sink()) {
            Channel end = reading ? r : w;
            Thread.currentThread().interrupt();
            try {
                if (reading) r.read(bytes());
                else w.write(new ByteBuffer[0]);
                throw new AssertionError("pre-interrupted operation");
            } catch (ClosedByInterruptException expected) {
                check(!end.isOpen() && Thread.currentThread().isInterrupted(), "preserve interrupt");
            } finally {
                Thread.interrupted();
            }
        }
    }

    public static void main(String... args) throws Exception {
        vectors();
        selectors();
        pressure();
        streaming();
        for (boolean reading : new boolean[]{true, false}) {
            for (String event : new String[]{"transfer", "peer", "close", "interrupt"}) waitForEnd(reading, event);
            preInterrupted(reading);
            System.out.println((reading ? "source" : "sink") + "|blocking|peer-close|async-close|interrupt|pre-interrupt");
        }
    }
}
