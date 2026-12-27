package java.net.spi;

import java.net.URLStreamHandlerFactory;

public abstract class URLStreamHandlerProvider implements URLStreamHandlerFactory {
    protected URLStreamHandlerProvider() {
        SecurityManager manager = System.getSecurityManager();
        if (manager != null) manager.checkPermission(new RuntimePermission("setFactory"));
    }
}
