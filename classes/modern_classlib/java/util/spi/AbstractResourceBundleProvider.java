package java.util.spi;

import java.io.IOException;
import java.util.Locale;
import java.util.ResourceBundle;
import java.util.ResourceBundle.Control;

public abstract class AbstractResourceBundleProvider implements ResourceBundleProvider {
    private final String[] formats;

    protected AbstractResourceBundleProvider() {
        this("java.properties");
    }

    protected AbstractResourceBundleProvider(String... formats) {
        if (formats.length == 0) throw new IllegalArgumentException("No bundle formats");
        this.formats = formats.clone();
        for (String format : this.formats) {
            if (!format.equals("java.class") && !format.equals("java.properties")) {
                throw new IllegalArgumentException("Unknown resource format " + format);
            }
        }
    }

    protected String toBundleName(String baseName, Locale locale) {
        return Control.getControl(Control.FORMAT_DEFAULT).toBundleName(baseName, locale);
    }

    public ResourceBundle getBundle(String baseName, Locale locale) {
        String name = toBundleName(baseName, locale);
        ClassLoader loader = getClass().getClassLoader();
        if (loader == null) loader = ClassLoader.getSystemClassLoader();
        Control control = Control.getControl(Control.FORMAT_DEFAULT);
        for (String format : formats) {
            try {
                ResourceBundle result = control.newBundle(name, Locale.ROOT, format, loader, false);
                if (result != null) return result;
            } catch (IOException | ReflectiveOperationException failure) {
                throw new InternalError(failure);
            }
        }
        return null;
    }
}
