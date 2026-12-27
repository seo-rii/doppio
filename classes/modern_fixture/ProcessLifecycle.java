package classes.modern_test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.management.ManagementFactory;
import java.lang.management.RuntimeMXBean;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

public final class ProcessLifecycle {
  private static void check(boolean value, String label) {
    if (!value) throw new AssertionError(label);
  }

  private static String drain(InputStream in) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buf = new byte[8];
    for (int count; (count = in.read(buf, 1, 7)) >= 0;) out.write(buf, 1, count);
    check(in.read() == -1, "stable EOF");
    in.close();
    return new String(out.toByteArray(), StandardCharsets.UTF_8);
  }

  private static Process start(String path) throws IOException {
    ProcessBuilder builder = new ProcessBuilder(path, "two words", "$literal", "");
    builder.environment().clear();
    return builder.start();
  }

  private static void exercise(String path) throws Exception {
    Process p = start(path);
    try {
      check(p.isAlive() && !p.waitFor(1, TimeUnit.MILLISECONDS), "timeout");
      try {
        p.exitValue();
        throw new AssertionError("early exit");
      } catch (IllegalThreadStateException expected) {}
      ProcessHandle h = p.toHandle();
      check(p.pid() > 0 && h.pid() == p.pid(), "child pid");
      check(h.parent().get().equals(ProcessHandle.current()), "parent");
      check(ProcessHandle.of(p.pid()).get().equals(h), "lookup");
      check(ProcessHandle.current().children().anyMatch(x -> x.equals(h)), "children");
      check(p.info().command().isPresent() && p.info().startInstant().isPresent(), "info");
      CompletableFuture<Process> done = p.onExit();
      CompletableFuture<ProcessHandle> handleDone = h.onExit();
      check(!done.isDone() && !handleDone.isDone(), "early completion");
      p.getOutputStream().write('A');
      p.getOutputStream().write(new byte[] {'x', 66, 67, 'y'}, 1, 2);
      p.getOutputStream().close();
      check(p.waitFor() == 7 && p.exitValue() == 7, "exit");
      check(done.get() == p && handleDone.get().equals(h), "completion");
      check(!p.isAlive() && !h.isAlive() && !ProcessHandle.of(h.pid()).isPresent(), "reaped");
      check("two words|$literal||ABC".equals(drain(p.getInputStream())), "stdout");
      check("stderr".equals(drain(p.getErrorStream())), "stderr");
    } finally {
      if (p.isAlive()) p.destroyForcibly();
    }
    for (int i = 0; i < 2; i++) {
      Process child = start(path);
      try {
        check(child.isAlive() && child.supportsNormalTermination(), "alive");
        if (i == 0) child.destroy();
        else check(child.destroyForcibly() == child, "forcible");
        check(child.waitFor(5, TimeUnit.SECONDS) && child.exitValue() != 0, "signal");
        check(!child.toHandle().destroy(), "no second kill");
      } finally {
        if (child.isAlive()) child.destroyForcibly();
      }
    }
    System.out.println("CHILD|argv=3|pipes=3|exit=7|cancel=2|reaped=true");
  }

  public static void main(String[] args) throws Exception {
    String mode = args[0];
    if ("child".equals(mode)) {
      exercise(args[1]);
    } else if ("metadata".equals(mode)) {
      ProcessHandle h = ProcessHandle.current();
      RuntimeMXBean runtime = ManagementFactory.getRuntimeMXBean();
      check(h.pid() > 0 && ProcessHandle.of(h.pid()).get().equals(h), "current");
      check(h.info().command().isPresent() && h.info().startInstant().isPresent(), "command");
      check(runtime.getStartTime() > 0 && runtime.getUptime() >= 0, "timing");
      check(runtime.getName().indexOf('@') > 0 && !runtime.getVmName().isEmpty(), "vm");
      check(ManagementFactory.getClassLoadingMXBean().getLoadedClassCount() > 0, "loaded");
      System.out.println("METADATA|current=true|uptime=true|loaded=true");
    } else {
      try {
        Process unexpected = new ProcessBuilder(args[1]).start();
        unexpected.destroyForcibly();
        throw new AssertionError("unexpected launch");
      } catch (IOException expected) {
        String why = expected.getMessage();
        if ("denied".equals(mode)) check(why.contains("denied by host"), why);
        else if ("browser".equals(mode)) check(why.contains("unavailable on this host"), why);
        else if ("missing".equals(mode)) check(why.contains("ENOENT"), why);
        else throw new AssertionError(mode);
        System.out.println("LAUNCH|" + mode);
      }
    }
  }
}
