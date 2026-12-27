package classes.modern_test;

import java.sql.*;
import java.util.stream.Stream;
import javax.sql.*;

public final class JdbcDefaults {
  static void check(boolean ok, String detail) {
    if (!ok) throw new AssertionError(detail);
  }

  static class Key implements ShardingKey {
    final Object value;
    Key(Object value) { this.value = value; }
  }
  static class Keys implements ShardingKeyBuilder {
    Object value;
    public ShardingKeyBuilder subkey(Object item, SQLType type) {
      check(type == JDBCType.INTEGER, "type");
      value = item;
      return this;
    }
    public ShardingKey build() { return new Key(value); }
  }
  static class Builder implements ConnectionBuilder {
    String user, password;
    ShardingKey key, parent;
    public ConnectionBuilder user(String value) { user = value; return this; }
    public ConnectionBuilder password(String value) { password = value; return this; }
    public ConnectionBuilder shardingKey(ShardingKey value) { key = value; return this; }
    public ConnectionBuilder superShardingKey(ShardingKey value) { parent = value; return this; }
    public Connection build() throws SQLException {
      if (!"user".equals(user) || !"secret".equals(password) || key == null || key != parent) {
        throw new SQLException("missing options");
      }
      return new LocalConnection();
    }
  }
  static class Source extends LocalDataSource {
    public ShardingKeyBuilder createShardingKeyBuilder() { return new Keys(); }
    public ConnectionBuilder createConnectionBuilder() { return new Builder(); }
  }


  static class PooledSource extends LocalConnectionPoolDataSource implements PooledConnectionBuilder {
    ShardingKey key, parent;
    String user, password;
    public PooledConnectionBuilder createPooledConnectionBuilder() { return this; }
    public PooledConnectionBuilder user(String value) { user = value; return this; }
    public PooledConnectionBuilder password(String value) { password = value; return this; }
    public PooledConnectionBuilder shardingKey(ShardingKey value) { key = value; return this; }
    public PooledConnectionBuilder superShardingKey(ShardingKey value) { parent = value; return this; }
    public PooledConnection build() {
      check("user".equals(user) && "secret".equals(password) && key != null && key == parent, "Pooled options");
      return new LocalPooledConnection();
    }
  }

  static class XASource extends LocalXADataSource implements XAConnectionBuilder {
    ShardingKey key, parent;
    String user, password;
    public XAConnectionBuilder createXAConnectionBuilder() { return this; }
    public XAConnectionBuilder user(String value) { user = value; return this; }
    public XAConnectionBuilder password(String value) { password = value; return this; }
    public XAConnectionBuilder shardingKey(ShardingKey value) { key = value; return this; }
    public XAConnectionBuilder superShardingKey(ShardingKey value) { parent = value; return this; }
    public XAConnection build() {
      check("user".equals(user) && "secret".equals(password) && key != null && key == parent, "XA options");
      return new LocalXAConnection();
    }
  }

  static void checkSources() throws SQLException {
    DataSource source = new LocalDataSource();
    ConnectionPoolDataSource pool = new LocalConnectionPoolDataSource();
    XADataSource xa = new LocalXADataSource();
    try { source.createConnectionBuilder(); throw new AssertionError("data source"); }
    catch (SQLFeatureNotSupportedException expected) {}
    try { pool.createPooledConnectionBuilder(); throw new AssertionError("pool"); }
    catch (SQLFeatureNotSupportedException expected) {}
    try { xa.createXAConnectionBuilder(); throw new AssertionError("XA"); }
    catch (SQLFeatureNotSupportedException expected) {}
    for (CommonDataSource s : new CommonDataSource[]{source, pool, xa}) {
      try { s.createShardingKeyBuilder(); throw new AssertionError("shard"); }
      catch (SQLFeatureNotSupportedException expected) {}
    }

    source = new Source();
    ShardingKey key = source.createShardingKeyBuilder().subkey(8, JDBCType.INTEGER).build();
    check(((Key)key).value.equals(8), "key");
    pool = new PooledSource();
    check(pool.createPooledConnectionBuilder().user("user").password("secret").shardingKey(key)
      .superShardingKey(key).build() instanceof LocalPooledConnection, "Pooled build");
    xa = new XASource();
    check(xa.createXAConnectionBuilder().user("user").password("secret").shardingKey(key)
      .superShardingKey(key).build() instanceof LocalXAConnection, "XA build");
    ConnectionBuilder builder = source.createConnectionBuilder();
    try { builder.build(); throw new AssertionError("incomplete"); }
    catch (SQLException expected) { check("missing options".equals(expected.getMessage()), "builder error"); }
    Connection connection = builder.user("user").password("secret").shardingKey(key).superShardingKey(key).build();
    connection.beginRequest();
    connection.endRequest();
    try { connection.setShardingKey(key); throw new AssertionError("single"); }
    catch (SQLFeatureNotSupportedException expected) {}
    try { connection.setShardingKey(key,key); throw new AssertionError("two"); }
    catch (SQLFeatureNotSupportedException expected) {}
    try { connection.setShardingKeyIfValid(key,2); throw new AssertionError("timeout"); }
    catch (SQLFeatureNotSupportedException expected) {}
    try { connection.setShardingKeyIfValid(key,key,2); throw new AssertionError("two timeout"); }
    catch (SQLFeatureNotSupportedException expected) {}
    check(!new LocalDatabaseMetaData().supportsSharding(), "metadata");
  }

  static void checkStatement() throws SQLException {
    Statement sql = new LocalStatement();
    check(sql.enquoteLiteral("O'Neil").equals("'O''Neil'"), "literal");
    check(sql.enquoteNCharLiteral("한'글").equals("N'한''글'"), "national");
    check(sql.isSimpleIdentifier("a_1") && !sql.isSimpleIdentifier("_a") && !sql.isSimpleIdentifier("é"), "simple");
    check(sql.isSimpleIdentifier("a".repeat(128)) && !sql.isSimpleIdentifier("a".repeat(129)), "length");
    check(sql.enquoteIdentifier("abc",false).equals("abc"), "unquoted");
    check(sql.enquoteIdentifier("abc",true).equals("\"abc\""), "quoted");
    check(sql.enquoteIdentifier("\"a b\"",false).equals("\"a b\""), "already quoted");
    check(sql.enquoteIdentifier("2a",false).equals("\"2a\""), "numeric");
    for (String invalid : new String[]{"", "a\"b", "a\0b", "\"\"", "a".repeat(129)}) {
      try { sql.enquoteIdentifier(invalid,false); throw new AssertionError("invalid name"); }
      catch (SQLException expected) {}
    }
    try { sql.enquoteLiteral(null); throw new AssertionError("null"); }
    catch (NullPointerException expected) {}
  }

  static void checkDrivers() throws SQLException {
    Driver driver = new LocalDriver();
    DriverManager.registerDriver(driver);
    try {
      check(DriverManager.drivers().anyMatch(d -> d == driver), "visible driver");
      Stream<Driver> snapshot = DriverManager.drivers();
      DriverManager.deregisterDriver(driver);
      check(snapshot.anyMatch(d -> d == driver), "driver snapshot");
      check(DriverManager.drivers().noneMatch(d -> d == driver), "deregistered");
    } finally {
      DriverManager.deregisterDriver(driver);
    }
  }

  public static void main(String[] args) throws Exception {
    for (Class<?> api : new Class<?>[]{CommonDataSource.class, DataSource.class,
        ConnectionPoolDataSource.class, XADataSource.class, Connection.class, Statement.class, DatabaseMetaData.class}) {
      for (java.lang.reflect.Method method : api.getDeclaredMethods()) {
        String name = method.getName();
        if (name.contains("Sharding") || name.endsWith("Builder") || name.startsWith("enquote") ||
            name.equals("beginRequest") || name.equals("endRequest") || name.equals("isSimpleIdentifier")) {
          check(method.isDefault() && java.util.Arrays.equals(method.getExceptionTypes(),
            new Class<?>[]{SQLException.class}), name);
        }
      }
    }
    checkSources();
    checkStatement();
    checkDrivers();
    System.out.println("JDBC|builders|sharding|metadata|quoting|drivers");
  }
}
