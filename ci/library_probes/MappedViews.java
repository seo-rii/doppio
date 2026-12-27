package classes.modern_test;

import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.MappedByteBuffer;
import java.nio.ReadOnlyBufferException;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import static java.nio.channels.FileChannel.MapMode.*;
import static java.nio.file.StandardOpenOption.*;

public final class MappedViews {
  private static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
  }

  private static void unmap(MappedByteBuffer view) throws Exception {
    Method getter = view.getClass().getMethod("cleaner");
    getter.setAccessible(true);
    Object ticket = getter.invoke(view);
    Method clean = ticket.getClass().getMethod("clean");
    clean.setAccessible(true);
    clean.invoke(ticket);
    clean.invoke(ticket);
  }

  private static int get(FileChannel channel, int index) throws IOException {
    ByteBuffer byteValue = ByteBuffer.allocate(1);
    check(channel.read(byteValue, index) == 1, "channel read");
    return byteValue.get(0) & 255;
  }

  private static void put(FileChannel channel, int index, int value) throws IOException {
    check(channel.write(ByteBuffer.wrap(new byte[]{(byte)value}), index) == 1, "channel write");
  }

  private static ByteBuffer region(ByteBuffer original, int start, int count) {
    ByteBuffer copy = original.duplicate();
    copy.limit(start + count);
    copy.position(start);
    return copy.slice();
  }

  private static void compare(Path file, Path link, Path old) throws Exception {
    Files.write(file, new byte[12288]);
    Files.createLink(link, file);
    MappedByteBuffer shared, peer, readonly, local;
    try (FileChannel first = FileChannel.open(file, READ, WRITE);
         FileChannel second = FileChannel.open(link, READ, WRITE);
         FileChannel third = FileChannel.open(link, READ)) {
      first.position(109);
      second.position(113);
      shared = first.map(READ_WRITE, 1, 9000);
      peer = second.map(READ_WRITE, 3, 8800);
      readonly = third.map(READ_ONLY, 5, 8700);
      local = second.map(PRIVATE, 1, 9000);
      shared.put(4, (byte)201);
      check(peer.get(2) == (byte)201 && readonly.get(0) == (byte)201, "overlap");
      check(get(second,5) == 201, "mapped write visible before force");
      CompletableFuture<Integer> observed = new CompletableFuture<>();
      Thread worker = new Thread(() -> {
        try {
          int previous = get(second,5);
          put(second,5,207);
          observed.complete(previous);
        } catch (Throwable error) {
          observed.completeExceptionally(error);
        }
      });
      worker.start();
      check(observed.get(15,TimeUnit.SECONDS)==201, "other thread");
      worker.join(15000);
      check(!worker.isAlive(), "worker cleanup");
      check(shared.get(4) == (byte)207 && local.get(4) == (byte)207, "channel to mapped");
      check(first.position() == 109 && second.position() == 113, "positional access");
      try {
        readonly.put(0,(byte)1);
        throw new AssertionError("read-only write");
      } catch (ReadOnlyBufferException expected) {}

      local.put(4,(byte)88);
      put(first,6,51);
      check(local.get(5)==0 && readonly.get(1)==51, "private page snapshot");
      shared.put(4299,(byte)77);
      check(local.get(4299)==77, "untouched private page");
      local.put(4299,(byte)55);
      local.force();
      check(peer.get(4297)==77 && get(second,5)==207, "private isolation");
      peer.force();
      shared.force(0,100);
      check(get(second,5)==207 && get(second,6)==51, "stale force");

      ByteBuffer slice = region(shared, 63, 32);
      slice.putInt(0,0x01020304);
      check(peer.getInt(61)==0x01020304, "typed slice");
      byte[] bytes = new byte[]{1,2,3,4,5,6,7,8,9,10,11,12};
      region(peer,77,bytes.length).put(bytes);
      ByteBuffer destination = region(shared,127,bytes.length);
      check(second.read(destination,80)==bytes.length, "channel into view");
      check(get(first,139)==12, "mapped destination");
      check(first.write(region(peer,125,bytes.length),160)==bytes.length, "channel from view");
      check(readonly.get(166)==12, "mapped source");

      first.position(80);
      check(first.read(new ByteBuffer[]{region(peer,230,5),region(peer,235,7)})==12, "scatter read");
      check(readonly.get(239)==12, "mapped scatter");
      second.position(300);
      check(second.write(new ByteBuffer[]{region(peer,230,5),region(peer,235,7)})==12, "gather write");
      check(get(first,311)==12, "mapped gather");

      first.truncate(4096);
      shared.force();
      peer.force();
      check(first.size()==4096 && readonly.get(1)==51, "truncate");
      put(second,12287,91);
      check(shared.get(4299)==0 && readonly.get(4295)==0, "regrown file");
      check(local.get(4299)==0 && local.get(4)==88, "private page truncate");
    }
    unmap(peer);
    shared.put(4,(byte)61);
    check(readonly.get(0)==61 && local.get(4)==88, "closed source channels");
    Files.move(file, old);
    Files.write(file,new byte[]{9,9,9,9,9,9});
    shared.put(4,(byte)62);
    shared.force();
    check(Files.readAllBytes(old)[5]==62 && Files.readAllBytes(file)[5]==9, "renamed mapping");
    Files.delete(old);
    Files.delete(link);
    shared.put(4,(byte)63);
    shared.force();
    check(readonly.get(0)==63 && Files.readAllBytes(file)[5]==9, "unlinked mapping");
    unmap(shared);
    check(readonly.get(0)==63, "independent lifetime");
    unmap(readonly);
    unmap(local);
  }

  public static void main(String[] args) throws Exception {
    Path dir = Files.createTempDirectory("mapped-views-");
    Path file = dir.resolve("data"), link = dir.resolve("alias"), old = dir.resolve("old");
    try {
      compare(file,link,old);
      System.out.println("MAPPED|overlap|channel|private|truncate|readonly|rename|unlink|clean");
    } finally {
      Files.deleteIfExists(link);
      Files.deleteIfExists(old);
      Files.deleteIfExists(file);
      Files.deleteIfExists(dir);
    }
  }
}
