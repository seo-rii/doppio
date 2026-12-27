package javax.swing;

import java.lang.annotation.*;

@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.TYPE)
public @interface SwingContainer {
  boolean value() default true;
  String delegate() default "";
}
