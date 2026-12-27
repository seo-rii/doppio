// Host-only source generator. Omit every default so the genuine inherited
// JDBC implementation runs on both the reference VM and each guest.
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.sql.*;
import java.util.Arrays;
import java.util.Comparator;
import javax.sql.*;

public final class JdbcAdapters {
  public static void main(String[] args) {
    System.out.println("package classes.modern_test;");
    for (Class<?> api : new Class<?>[]{Connection.class, Statement.class, DatabaseMetaData.class,
          DataSource.class, ConnectionPoolDataSource.class, XADataSource.class, Driver.class,
          PooledConnection.class, XAConnection.class}) {
      System.out.println("class Local" + api.getSimpleName() + " implements " + api.getName() + " {");
      Method[] methods = api.getMethods();
      Arrays.sort(methods, Comparator.comparing(Method::toString));
      for (Method method : methods) {
        if (!Modifier.isAbstract(method.getModifiers())) continue;
        System.out.print("public " + method.getReturnType().getCanonicalName() + " " + method.getName() + "(");
        Class<?>[] parameters = method.getParameterTypes();
        for (int i = 0; i < parameters.length; i++) {
          if (i != 0) System.out.print(",");
          System.out.print(parameters[i].getCanonicalName() + " p" + i);
        }
        System.out.println(") { throw new AssertionError(\"" + method.getName() + "\"); }");
      }
      System.out.println("}");
    }
  }
}
