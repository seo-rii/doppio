package javax.lang.model.element;

import javax.lang.model.UnknownEntityException;
import javax.lang.model.element.ModuleElement.Directive;

public class UnknownDirectiveException extends UnknownEntityException {
  private static final long serialVersionUID = 269L;
  private final transient Directive directive;
  private final transient Object parameter;

  public UnknownDirectiveException(Directive directive, Object parameter) {
    super("Unknown directive: " + directive);
    this.directive = directive;
    this.parameter = parameter;
  }

  public Directive getUnknownDirective() { return directive; }
  public Object getArgument() { return parameter; }
}
