package probe.observer;

import probe.friend.Secret;

public final class BadAccess {
    public static int attempt() { return Secret.code(); }
}
