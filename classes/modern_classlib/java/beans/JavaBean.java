package java.beans;

import java.lang.annotation.*;

@Documented
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.TYPE)
public @interface JavaBean {
  String description() default "";
  String defaultProperty() default "";
  String defaultEventSet() default "";
}
