package javax.security.auth.kerberos;

import java.util.Arrays;
import java.util.Objects;
import javax.security.auth.Destroyable;

/** Encoded message and principals only. The encoded payload stays opaque. */
public final class KerberosCredMessage implements Destroyable {
  private final KerberosPrincipal sender, recipient;
  private final byte[] encoded;
  private volatile boolean destroyed;

  public KerberosCredMessage(KerberosPrincipal sender, KerberosPrincipal recipient, byte[] encoded) {
    this.sender = Objects.requireNonNull(sender);
    this.recipient = Objects.requireNonNull(recipient);
    this.encoded = encoded.clone();
  }

  private void ensureLive() {
    if (destroyed) throw new IllegalStateException("This object is no longer valid");
  }

  public byte[] getEncoded() {
    synchronized (this) {
      ensureLive();
      return encoded.clone();
    }
  }
  public KerberosPrincipal getSender() { ensureLive(); return sender; }
  public KerberosPrincipal getRecipient() { ensureLive(); return recipient; }

  @Override public void destroy() {
    synchronized (this) {
      Arrays.fill(encoded, (byte) 0);
      destroyed = true;
    }
  }
  @Override public boolean isDestroyed() { return destroyed; }
  @Override public int hashCode() { return destroyed ? -1 : Objects.hash(sender, recipient, Arrays.hashCode(encoded)); }
  @Override public boolean equals(Object other) {
    if (this == other) return true;
    if (destroyed || !(other instanceof KerberosCredMessage)) return false;
    KerberosCredMessage that = (KerberosCredMessage) other;
    return !that.destroyed && sender.equals(that.sender) && recipient.equals(that.recipient)
        && Arrays.equals(encoded, that.encoded);
  }
  @Override public String toString() {
    return destroyed ? "Destroyed KerberosCredMessage" : "KRB_CRED from " + sender + " to " + recipient;
  }
}
