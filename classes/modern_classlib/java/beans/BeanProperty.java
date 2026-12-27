package java.beans;

import java.lang.annotation.*;

@Documented
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface BeanProperty {
  boolean bound() default true;
  boolean expert() default false;
  boolean hidden() default false;
  boolean preferred() default false;
  boolean required() default false;
  boolean visualUpdate() default false;
  String description() default "";
  String[] enumerationValues() default {};
}
