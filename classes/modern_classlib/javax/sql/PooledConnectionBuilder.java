package javax.sql;

import java.sql.ShardingKey;
import java.sql.SQLException;

public interface PooledConnectionBuilder {
  PooledConnectionBuilder user(String user);
  PooledConnectionBuilder password(String password);
  PooledConnectionBuilder shardingKey(ShardingKey key);
  PooledConnectionBuilder superShardingKey(ShardingKey key);
  PooledConnection build() throws SQLException;
}
