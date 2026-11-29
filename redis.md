# Redis driver

Configure Redis Streams as Murmur’s transport so Laravel publishers and multiple SSE servers share live events and retained replay history.

## Configure shared Redis

Use Redis 7.0 or later to share live events and replay history across Murmur nodes. The Laravel app needs a Redis client, either the phpredis extension or `predis/predis`. CI tests both clients. Murmur uses raw Redis commands and supports non-cluster connections. Set `MURMUR_DRIVER=redis` and the same `MURMUR_SECRET` in the Laravel application and on every Murmur node. Point each node at the shared Redis instance and database with `MURMUR_REDIS_URL`.

```dotenv filename=".env"
MURMUR_DRIVER=redis
MURMUR_REDIS_URL=redis://redis.internal:6379/0
MURMUR_PUBLIC_URL=https://events.example.com
```

Configure the Laravel connection named by `MURMUR_REDIS_CONNECTION` to reach the same Redis instance and database. Laravel appends events to the stream using that connection. Both sides use `database.redis.options.prefix` followed by `murmur.redis.stream` as the stream key. Keep these settings and `murmur.server.log_size` identical in the app and on every node, and enter the stream name without the prefix in `murmur.redis.stream`. The app uses the log size to trim the stream with `MAXLEN ~`. Each Murmur node uses Redis stream metadata to detect whether a reconnecting subscriber's cursor predates the retained history.

Run `php artisan murmur:serve` on each node and route `/sse` through a load balancer with response buffering disabled. Route `POST` and `OPTIONS` on `/sse/subscriptions` for live changes and on `/sse/whisper` when client events are enabled. With the Redis driver, a node starts listening only after it can reach Redis and resolve its starting cursor. It logs one message while waiting for Redis. A node listens on `127.0.0.1` by default, so set `MURMUR_HOST` to an address the load balancer can reach. Set `MURMUR_PUBLIC_URL` to the load balancer's public base URL. Each node reads the same stream, so a reconnect can resume on any node while its cursor is retained. The Redis driver disables the server's `POST /publish` endpoint.

The settings are listed under [Redis transport](./configuration.md#redis-transport), the stream entry format under [publish through Redis](./wire-protocol.md#publish-through-redis), and the proxy setup under [running in production](./production.md).

## Relay subscription changes

Route `POST /sse/subscriptions` to the same Murmur pool as `/sse`. The receiving node authorizes the request and uses Redis Pub/Sub to send the desired topics and verified grants to the node that owns the stream. Nodes authenticate relay messages with `MURMUR_SECRET`. Use the same `MURMUR_REDIS_RELAY_PREFIX` on nodes serving the same deployment. Sticky sessions are optional.

If the relay cannot reach the owner, returns no usable reply, or exhausts its outbound budget, the request returns 404 with `connection_not_found`. The JavaScript client can reconnect with its desired topics and replay cursor. See [live changes](./wire-protocol.md#change-subscriptions) and [relay metrics](./metrics.md#metric-names).

## Sender exclusion during upgrades

For [tab exclusion](./wire-protocol.md#sender-exclusion), publishers store the bare connection ID in `except` and the suffix in `except_tab`. Updated readers combine the fields for live delivery and replay. A reader on the previous release ignores `except_tab` and skips all streams with the stored connection ID. During a rolling upgrade or rollback, this excludes every tab of a matching shared stream on an older node.

A Laravel publisher on v0.1.3 ignores a tab-suffixed socket ID in `toOthers()`, so every subscribed tab receives the event, including the sender. Passing a suffixed ID directly to that version’s `Murmur::publish()` throws `InvalidArgumentException`. Upgrade Laravel publishers before SSE nodes. When rolling back, roll back SSE nodes first.

## Reader outages and replay

During a Redis outage, each server retries its stream read one second after a failure. Murmur logs when the reader loses its connection and when it recovers. Each node reads at most 1,000 entries at a time, and checks for trimming on recovery and before delivering a batch that reaches the configured log size or 1,000 entries, whichever is smaller. If Redis has trimmed past the reader's cursor, Murmur sends `murmur.gap` to connected subscribers before delivering the retained events. This detection relies on `murmur.server.log_size` being identical in the application and on every node: if the application trims to a smaller size than a node expects, for example during a rolling deploy that changes `MURMUR_LOG_SIZE`, that node can skip trimmed events without signalling a gap. Trimming the stream by other means (`XTRIM`, `MINID`, `XDEL`) and deleting or recreating the key are not detected either. The check can signal a gap when nothing a subscriber needed was lost: when the only trimmed entries were ones it had already received, and when a reader is so far behind that trimming races the check. Size `log_size` well above the backlog a node can accumulate between reads; a gap reaches every connected subscriber at once. If the check fails, the reader retries from its previous cursor.

Every subscription samples the tail. Tail samples and replay queries share one Redis connection per Murmur process. Each command has a 5 second deadline by default. A command that exceeds its deadline closes that shared connection and fails all samples and replay queries queued on it. Each failed subscription ends before `murmur.attached` and increments `murmur_replay_failures_total`. Clients that rebuild their subscription URL should honor the stream's `retry:` delay or apply their own backoff when a stream ends before the marker.

> [!TIP]
> Synchronize clocks across the Laravel application, Murmur nodes, and Redis. `stream_cursor_margin_ms` sets how much skew to allow in stream start cursors.

## Replay storage trade-off

Murmur uses one global Redis stream for all topics. A subscriber can resume with one cursor, event IDs have a total order, and each Murmur node needs one live reader regardless of how many topics it serves. A reconnect with an old cursor can scan the whole retained range after that cursor, including entries on unrelated topics. Redis trims the stream approximately to `murmur.server.log_size` entries, so a noisy topic shortens the history available to every topic. Replay stops scanning if matching events exceed `server.max_replay_events`, and the server discards replay frames if their encoded size exceeds half of `server.max_buffer_bytes`. Clients that track numbered heartbeats can resume quiet subscriptions from a recent cursor, reducing replay work and the chance of a gap after unrelated traffic has trimmed the stream. Account for aggregate publish volume when choosing a log size, especially when clients reconnect after long interruptions.

## Redis Sentinel and Cluster

The server's `clue/redis-react` client connects to one endpoint. It supports `redis://` over TCP, `rediss://` over TLS, and `redis+unix://` for a Unix socket. It supports password-only `AUTH` and database selection through the URI. Redis ACL usernames, Sentinel discovery, and Cluster slot routing and redirects are unsupported by this client. For failover, give Murmur a stable endpoint or proxy that routes to the writable primary and supports blocking stream reads. Configure Laravel's publishing connection to reach the same Redis database. [Client documentation](https://github.com/clue/reactphp-redis/blob/v2.8.0/README.md), [connection source](https://github.com/clue/reactphp-redis/blob/v2.8.0/src/Factory.php), [Redis reply handling](https://github.com/clue/reactphp-redis/blob/v2.8.0/src/StreamingClient.php).

## Presence

All Murmur nodes and workers using the same stream must share the presence settings. Redis stores member records and connection reference counts by topic, with per-node indexes for cleanup. Lua scripts serialize joins and leaves with their stream writes. The first reference creates the member and appends a joined event. Removing the last reference appends a left event. A join samples the snapshot and the log tail in the same script.

Nodes renew their lease and check for dead nodes every 5 seconds. Redis time determines whether a heartbeat is more than 15 seconds old. A surviving node reaps the dead node's entries in batches and appends leave events as member reference counts reach zero. Nodes can refresh their snapshots after reaping changes the membership generation. When the presence store cannot complete a membership operation, the server can report `unavailable` and retry. Membership retries start at 250 milliseconds and double up to 5 seconds. Clients retain their last list until an update arrives.

The full Redis stream key, including Laravel's prefix, must have a nonempty Redis hash tag or contain no braces. With a tag, Murmur reuses it for the presence keys. With no braces, Murmur uses the full stream key as the tag. This puts the stream and all keys touched by presence scripts in the same Redis Cluster slot. The server also checks that the payload limit fits a maximal joined event. Set it to at least the member byte limit plus 411 bytes, or 2,459 bytes with the default member limit.

In addition to event transport permissions, the server's Redis credentials must allow `EVALSHA`, `EVAL`, `TIME`, `XADD`, `XREVRANGE`, `HGET`, `HSET`, `HDEL`, `HGETALL`, `HVALS`, `HLEN`, `HINCRBY`, `SADD`, `SREM`, `SCARD`, `SRANDMEMBER`, `ZADD`, `ZSCORE`, `ZRANGEBYSCORE`, `ZREM`, `HSETNX`, and `EXPIRE` on the applicable keys. See [presence settings](./configuration.md#presence-and-client-events).

## Client events

The entry node forwards a whisper to the stream owner, which checks current authorization and sends the accepted frame through Redis Pub/Sub on `<relay prefix>:whisper`. Each node skips unsubscribed topics and verifies the signed message and topic before local delivery. Keep node clocks synchronized. Nodes discard messages more than 60 seconds old or more than 60 seconds in the future, and report observed clock skew at most once per minute.

The built-in Redis relay uses separate `<relay prefix>:<node>:whisper` channels for forwarded requests and replies, with separate budgets from live subscription changes. The shared fan-out and the forwarding path each cap concurrent pending operations at 1,000. A custom relay carries forwarded whispers on its own transport alongside changes, and still requires the Redis event log for shared fan-out. Give the server Redis Pub/Sub permissions for the whisper channels when enabling client events. Whispers are best effort and have no replay.
