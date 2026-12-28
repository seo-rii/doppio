package classes.modern_test;

import java.util.concurrent.*;

public class UtilJoinActions {
  public static void main(String... args) throws Exception {
    int[] calls = {0};
    Runnable action = () -> { calls[0]++; };
    var first = ForkJoinTask.adaptInterruptible(action);
    var second = ForkJoinTask.adaptInterruptible(action, "ok");
    System.out.println("actions=" + first.invoke() + "/" + second.invoke() + "/" + calls[0]);
    var failure = ForkJoinTask.adaptInterruptible(() -> { throw new java.io.IOException(); });
    failure.quietlyInvoke();
    System.out.println("checked=" + failure.getException().getClass().getName());
  }
}
