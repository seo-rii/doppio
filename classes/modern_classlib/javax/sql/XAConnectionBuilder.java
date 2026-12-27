package javax.sql;

import java.sql.ShardingKey;
import java.sql.SQLException;

public interface XAConnectionBuilder {
  XAConnectionBuilder user(String user);
  XAConnectionBuilder password(String password);
  XAConnectionBuilder shardingKey(ShardingKey key);
  XAConnectionBuilder superShardingKey(ShardingKey key);
  XAConnection build() throws SQLException;
}
