package java.util;

/** The VM installs the reciprocal InnerClasses attributes on this type
 * and the retained ServiceLoader class. */
public interface ServiceLoader$Provider<S> extends java.util.function.Supplier<S> {
  java.lang.Class<? extends S> type();
  S get();
}
