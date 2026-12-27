package java.sql;

public interface ConnectionBuilder {
  ConnectionBuilder user(String user);
  ConnectionBuilder password(String password);
  ConnectionBuilder shardingKey(ShardingKey key);
  ConnectionBuilder superShardingKey(ShardingKey key);
  Connection build() throws SQLException;
}
