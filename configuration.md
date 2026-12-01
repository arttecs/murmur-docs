# Configuration reference

Look up Murmur configuration keys, environment variables, and defaults for the Laravel publisher, SSE server, Redis, metrics, and lifecycle worker.

Edit `config/murmur.php` after publishing it. The environment variables shown below map to the corresponding configuration keys.

## Transport and URLs

The `redis` driver is described in [Redis driver](./redis.md), and custom drivers in [Extending Murmur](./extending.md).

| Key | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `driver` | `MURMUR_DRIVER` | `http` | Transport used by Laravel and the server. Use http for one server, redis to share history across servers, or a registered custom driver. |
| `secret` | `MURMUR_SECRET` | `null` | Shared signing secret for subscription tokens and HTTP publish requests. Set the same secret of at least 32 bytes in Laravel and on every server. |
| `public_url` | `MURMUR_PUBLIC_URL` | `http://127.0.0.1:8080` | Base URL for browser subscriptions. Set it to the public proxy or load balancer URL when browsers reach the server through an intermediary. |
| `publish_url` | `MURMUR_PUBLISH_URL` | `http://127.0.0.1:8080` | Base URL Laravel uses for HTTP publishing. Set it to the address reachable from the Laravel application. |
| `token_ttl` | `MURMUR_TOKEN_TTL` | `900` | Subscription token lifetime in seconds. Adjust how long a client can subscribe before it needs a fresh token. |
| `stream_cursor_margin_ms` | `MURMUR_STREAM_CURSOR_MARGIN_MS` | `1000` | Milliseconds to subtract from a new stream cursor. Increase this if clocks on the application and event hosts can differ. |

## Server

See [reverse proxies](./reverse-proxies.md) for proxy configuration and [running in production](./production.md) for connection limits, shutdown, and logging.

| Key | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `server.host` | `MURMUR_HOST` | `127.0.0.1` | Address to bind. Change this to accept traffic from another host. |
| `server.port` | `MURMUR_PORT` | `8080` | TCP port to listen on. Change this if the default port is in use. |
| `server.workers` | `MURMUR_WORKERS` | `1` | Server processes sharing the port, from 1 to 64. `murmur:serve --workers=N` overrides it. See [Several workers on one port](./production.md#several-workers-on-one-port). |
| `server.backlog` | `MURMUR_BACKLOG` | `4096` | Listen backlog, from 1 to 65535. The kernel caps it at `net.core.somaxconn` on Linux or `kern.ipc.somaxconn` on macOS. |
| `server.gc_interval` | `MURMUR_GC_INTERVAL` | `300.0` | Seconds between cycle collections in `murmur:serve`, at least 1. Set to `0` to keep PHP's automatic collector. |
| `server.live_subscriptions` | `MURMUR_LIVE_SUBSCRIPTIONS` | `true` | Enable changes on an open stream. |
| `server.subscription_changes_per_minute` | `MURMUR_SUBSCRIPTION_CHANGES_PER_MINUTE` | `120` | Per-stream burst and refill per minute for live changes. |
| `server.max_subscription_bytes` | `MURMUR_MAX_SUBSCRIPTION_BYTES` | `32768` | Maximum JSON body size for stream openings and live changes. |
| `server.relay_timeout` | `MURMUR_RELAY_TIMEOUT` | `2.0` | Seconds to wait for a subscription relay reply. |
| `server.relay_sends_per_minute` | `MURMUR_RELAY_SENDS_PER_MINUTE` | `6000` | Outbound relay burst and refill per minute per node. |
| `server.heartbeat` | `MURMUR_HEARTBEAT` | `20.0` | Seconds between SSE heartbeats. Keep this below the proxy idle timeout. |
| `server.retry_ms` | `MURMUR_RETRY_MS` | `3000` | Milliseconds clients should wait before reconnecting. Increase this to ease reconnect spikes. |
| `server.log_size` | `MURMUR_LOG_SIZE` | `10000` | Retained event count across all topics. Increase this to keep more replay history. |
| `server.max_connections` | `MURMUR_MAX_CONNECTIONS` | `900` | Maximum open SSE connections. Size this for your event loop and host capacity. |
| `server.max_sockets` | `MURMUR_MAX_SOCKETS` | `1000` | Maximum open TCP sockets, including SSE. Keep room above the SSE limit for HTTP requests. |
| `server.request_timeout` | `MURMUR_REQUEST_TIMEOUT` | `10.0` | Seconds allowed to complete an HTTP request. Increase this for slower uploads. |
| `server.max_replay_events` | `MURMUR_MAX_REPLAY_EVENTS` | `1000` | Maximum events per replay. Increase this if clients must recover longer interruptions. |
| `server.max_topics_per_connection` | `MURMUR_MAX_TOPICS_PER_CONNECTION` | `50` | Maximum topics in one subscription. Adjust this for clients that combine topics. |
| `server.max_topics_per_publish` | `MURMUR_MAX_TOPICS_PER_PUBLISH` | `100` | Maximum topics in one publish request. Laravel splits longer lists into several requests. |
| `server.max_payload_bytes` | `MURMUR_MAX_PAYLOAD_BYTES` | `65536` | Maximum publish payload size in bytes. With Redis presence enabled, the minimum is the member byte limit plus 411 bytes (2,459 bytes by default). |
| `server.max_buffer_bytes` | `MURMUR_MAX_BUFFER_BYTES` | `1048576` | Maximum buffered bytes per SSE connection. With presence enabled, the minimum is eight times the sum of the member byte limit and 768 bytes (22,528 bytes by default). |
| `server.allowed_origins` | `MURMUR_ALLOWED_ORIGINS` | `[]` | Comma-separated browser origins allowed for SSE. Requests without an `Origin` header and requests from the origin of `MURMUR_PUBLIC_URL` are also accepted. Use `*` to allow every origin. |
| `server.signature_tolerance` | `MURMUR_SIGNATURE_TOLERANCE` | `60` | Allowed difference in seconds between the server clock and an HTTP publish timestamp. |
| `server.loop_lag_threshold_ms` | `MURMUR_LOOP_LAG_THRESHOLD_MS` | `100` | Warn when the event loop timer fires more than this many milliseconds late. Must be positive. |
| `server.shutdown_grace` | `MURMUR_SHUTDOWN_GRACE` | `5.0` | Seconds to drain connections and flush lifecycle batches from the start of shutdown. |
| `server.shutdown_spread` | `MURMUR_SHUTDOWN_SPREAD` | `2.0` | Seconds over which to end open streams on shutdown. Set to zero to end them together. Must be less than the shutdown grace period. |
| `server.log_channel` | `MURMUR_LOG_CHANNEL` | `null` | Laravel channel for server errors and startup or shutdown messages. The server writes from inside the event loop. Choose a fast local channel such as stderr, a file, or syslog that makes no network requests. |

## Presence and client events

| Key | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `server.presence` | `MURMUR_PRESENCE` | `true` | Enable member tracking. Presence topics still require member credentials when tracking is disabled. |
| `server.presence_max_members` | `MURMUR_PRESENCE_MAX_MEMBERS` | `100` | Maximum distinct members per topic. Integer of at least 1. |
| `server.presence_max_member_bytes` | `MURMUR_PRESENCE_MAX_MEMBER_BYTES` | `2048` | Maximum encoded bytes of the entire member claim. Integer of at least 64. With presence enabled, at most 64,768 and subject to the buffer limit below. |
| `server.presence_leave_grace` | `MURMUR_PRESENCE_LEAVE_GRACE` | `5.0` | Seconds to defer removal after a stream leaves. From 0 through 3,600 seconds. |
| `server.client_events` | `MURMUR_CLIENT_EVENTS` | `false` | Enable client events on private and presence channels. Requires live subscriptions. |
| `server.max_whisper_bytes` | `MURMUR_MAX_WHISPER_BYTES` | `4096` | Request body limit in bytes. Integer of at least 64. When client events are enabled, at most `MURMUR_MAX_PAYLOAD_BYTES`. |
| `server.whispers_per_minute` | `MURMUR_WHISPERS_PER_MINUTE` | `300` | Per-stream whisper rate. Integer from 1 through 1,000,000. |
| `server.whisper_sends_per_minute` | `MURMUR_WHISPER_SENDS_PER_MINUTE` | `6000` | Node budgets for accepting and forwarding whispers and admitting forwarded requests from each sending node. Integer from 1 through 1,000,000. |

The buffer limit counts output the client has not taken yet. On a plain TCP listener, the default, it counts the bytes the kernel has not accepted for that socket: a burst larger than the limit is delivered while the kernel accepts it, and the stream closes as `slow_consumer` once the queued bytes exceed the limit. Whisper dropping and presence snapshot pacing follow the same queue.

With presence enabled, startup requires `MURMUR_MAX_BUFFER_BYTES` of at least eight times the sum of the member byte limit and 768 bytes. The default member limit requires 22,528 bytes. See [Redis presence](./redis.md#presence) for the additional stream key, payload, and ACL requirements.

With client events enabled, startup refuses disabled live subscriptions, a whisper body limit above the publish payload limit, or a subscription relay without Redis fan-out.

## HTTP publisher

| Key | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `http.timeout` | `MURMUR_HTTP_TIMEOUT` | `2.0` | Total request deadline in seconds. |
| `http.connect_timeout` | `MURMUR_HTTP_CONNECT_TIMEOUT` | `1.0` | Connection deadline in seconds. |

## Redis transport

See [Redis driver](./redis.md).

| Key | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `redis.connection` | `MURMUR_REDIS_CONNECTION` | `default` | Name of the Laravel Redis connection used to append events. |
| `redis.url` | `MURMUR_REDIS_URL` | `redis://127.0.0.1:6379` | Redis URL used by the server for live reading and replay. |
| `redis.relay_prefix` | `MURMUR_REDIS_RELAY_PREFIX` | `murmur:relay` | Redis Pub/Sub prefix for subscription changes and forwarded whispers (`<prefix>:<node>:whisper`). The shared whisper fan-out uses `<prefix>:whisper`, including when no relay is configured. |
| `redis.stream` | `MURMUR_REDIS_STREAM` | `murmur:events` | Stream name before Laravel's Redis key prefix. With presence enabled, the full key including Laravel’s prefix must contain a nonempty Redis hash tag or no braces. |
| `redis.query_timeout` | `MURMUR_REDIS_QUERY_TIMEOUT` | `5.0` | Seconds allowed for a Redis query outside the blocking live read. Increase this for slower Redis round trips. |
| `redis.block_ms` | `MURMUR_REDIS_BLOCK_MS` | `5000` | Milliseconds Redis waits for new events during a live read. A stalled reader is replaced 5 seconds after this wait. |

## Metrics snapshots

See [Metrics](./metrics.md#store-snapshots-for-laravel).

| Key | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `metrics.store` | `MURMUR_METRICS_STORE` | `null` | Snapshot store. Set to `database`, `redis`, `cache`, or a registered custom store. |
| `metrics.interval` | `MURMUR_METRICS_INTERVAL` | `15.0` | Seconds between recording attempts. With lifecycle events enabled, busy ticks coalesce into a single due snapshot. |
| `metrics.ttl` | `MURMUR_METRICS_TTL` | `60` | Age in seconds at which a snapshot becomes stale. Must exceed the interval. |
| `metrics.timeout` | `MURMUR_METRICS_TIMEOUT` | `10.0` | Seconds to wait for an acknowledgement before reporting a timeout. The server keeps waiting for the reply. |
| `metrics.node` | `MURMUR_NODE` | `null` | Server identifier for metric snapshots and lifecycle events. Defaults to the hostname and listening port. |
| `metrics.only` | `MURMUR_METRICS_ONLY` | `[]` | Comma-separated metric names to record. An empty list records all server metrics. |
| `metrics.database.connection` | `MURMUR_METRICS_DB_CONNECTION` | `null` | Laravel database connection. Uses the application default when unset. |
| `metrics.database.table` | `MURMUR_METRICS_DB_TABLE` | `murmur_metrics` | Table where the database store keeps snapshots. |
| `metrics.redis.connection` | `MURMUR_METRICS_REDIS_CONNECTION` | `default` | Laravel Redis connection for snapshots. |
| `metrics.redis.key` | `MURMUR_METRICS_REDIS_KEY` | `murmur:metrics` | Redis hash key before Laravel applies its prefix. |
| `metrics.cache.store` | `MURMUR_METRICS_CACHE_STORE` | `null` | Laravel cache store. Uses the application default when unset. |
| `metrics.cache.prefix` | `MURMUR_METRICS_CACHE_PREFIX` | `murmur:metrics:` | Prefix applied to the cache entries and their index. |

## Lifecycle worker

See [Lifecycle events](./lifecycle.md).

| Key | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `lifecycle.enabled` | `MURMUR_LIFECYCLE_EVENTS` | `false` | Dispatch connection lifecycle events through the Artisan worker. |
| `lifecycle.buffer` | `MURMUR_LIFECYCLE_BUFFER` | `1000` | Positive maximum number of waiting records. Overflow evicts the oldest records. |
| `lifecycle.batch` | `MURMUR_LIFECYCLE_BATCH` | `100` | Positive maximum record count per batch. Must be at most `lifecycle.buffer`. |
| `lifecycle.interval` | `MURMUR_LIFECYCLE_INTERVAL` | `1.0` | Positive, finite number of seconds between attempts to flush partial batches. |
| `lifecycle.timeout` | `MURMUR_LIFECYCLE_TIMEOUT` | `10.0` | Positive, finite number of seconds before reporting a missing lifecycle acknowledgement. |

## Origins, capacity, and replay

Write `MURMUR_ALLOWED_ORIGINS` as a comma-separated list. Murmur trims whitespace and drops empty entries. Keep `server.max_sockets` at least as high as `server.max_connections`.

A subscriber receives `murmur.gap` in place of a replay if the requested history exceeds `server.max_replay_events` matching events or if the encoded replay frames exceed half of `server.max_buffer_bytes`. The attach marker still carries the sampled tail, and the connection continues delivering live events.
