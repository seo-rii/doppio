package java.lang.instrument;

public class UnmodifiableModuleException extends RuntimeException {
    private static final long serialVersionUID = 6912511912351080644L;

    public UnmodifiableModuleException() {}

    public UnmodifiableModuleException(String message) {
        super(message);
    }
}
