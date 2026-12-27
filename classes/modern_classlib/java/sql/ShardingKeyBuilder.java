package java.sql;

public interface ShardingKeyBuilder {
  ShardingKeyBuilder subkey(Object value, SQLType type);
  ShardingKey build() throws SQLException;
}
