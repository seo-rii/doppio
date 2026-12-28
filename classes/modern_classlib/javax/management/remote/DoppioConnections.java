package javax.management.remote;

import java.io.IOException;
import javax.management.MBeanServerConnection;
import javax.security.auth.Subject;

final class DoppioConnections {
  static MBeanServerConnection getMBeanServerConnection(JMXConnector connector, Subject subject) throws IOException {
    if (subject != null) throw new UnsupportedOperationException("Subject Delegation has been removed.");
    return connector.getMBeanServerConnection();
  }
}
