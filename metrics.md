# Metrics

Read Murmur SSE server metrics as Prometheus text or store per-node snapshots in Laravel using a database, Redis, or the cache.

Each server process collects metrics in memory. Storing snapshots is off by default. Murmur has no HTTP metrics route.

The settings are listed under [metrics snapshots](./configuration.md#metrics-snapshots). For liveness and readiness, use the [health endpoints](./production.md#health-and-readiness). To keep snapshots in your own storage, [register a metrics store](./extending.md#register-custom-implementations).

## Read metrics in the server process

`Server::metrics()` returns the process's `Arttecs\Murmur\Server\Metrics` registry.

- `snapshot()` returns a list of samples, each with `name`, `type`, `help`, `labels`, and `value`.
- `value($name, $labels = [])` returns one series, or `null` when it has no sample yet.
- `toPrometheus()` returns the snapshot in the Prometheus text exposition format (0.0.4).
- `Metrics::names()` lists the metric names supplied by the server.

Register a callback with `Murmur::serving()` in a service provider's `boot()` method to receive the server and its event loop before it starts listening.

```php
use Arttecs\Murmur\Facades\Murmur;
use Arttecs\Murmur\Server\Server;
use Illuminate\Support\Facades\Log;
use React\EventLoop\LoopInterface;

Murmur::serving(function (Server $server, LoopInterface $loop): void {
    $loop->addPeriodicTimer(15.0, function () use ($server): void {
        Log::channel('stderr')->info('murmur', [
            'connections' => $server->metrics()->value('murmur_connections'),
            'events_sent' => $server->metrics()->value('murmur_events_sent_total'),
        ]);
    });
});
```

The callback runs in the server process. Keep timer callbacks fast and local, such as writing to stderr, and keep blocking store or network calls out of the event loop. The metrics with a `status` label gain a sample on the first response with that status. For example, a request to `POST /publish` on a server using the Redis transport counts under `status="404"`.

## Store snapshots for Laravel

Set `MURMUR_METRICS_STORE` in the Laravel app and on each Murmur server, and point them to the same store. The metrics store is independent of the Murmur event transport.

- **Database.** Set `MURMUR_METRICS_STORE=database`. Set the database connection and table before publishing and running the migration. The migration uses the configured connection and table.
- **Redis.** Set `MURMUR_METRICS_STORE=redis`. Use the same Laravel Redis connection, prefix, and metrics hash key on each host. Both PhpRedis and Predis work.
- **Cache.** Set `MURMUR_METRICS_STORE=cache` and choose a Laravel cache store shared by the worker processes and the app, such as Redis or the database cache. Use the same metrics key prefix on each host. Snapshots and their index expire in the cache. Concurrent index updates use an atomic lock when the cache store supports it and are last-writer-wins otherwise.

For the database store, publish and run the migration once during setup.

```bash
php artisan vendor:publish --tag=murmur-migrations
php artisan migrate
```

Each store keeps the latest snapshot for each node. A node identifies one `murmur:serve` process and defaults to `hostname:port` using the listening port, including a `--port` override. Set a distinct `MURMUR_NODE` for each process if the defaults collide. Node names can use up to 128 ASCII letters, digits, dots, underscores, colons, or hyphens. Set `MURMUR_METRICS_ONLY` to a comma-separated selection from the metric names below, or leave it blank to record all of them.

Murmur starts one Artisan worker before the server opens sockets when either metrics persistence or lifecycle events are enabled. The server sends the first snapshot as soon as it starts listening and checks for a new snapshot on each metrics interval. The worker performs store I/O while the server continues serving SSE. With metrics persistence alone, the server skips ticks while a snapshot is pending. When both features are enabled, the server remembers at most one due snapshot and alternates between the two when both are due. Murmur reports a timeout once if a snapshot reply exceeds `metrics.timeout` or a batch reply exceeds `lifecycle.timeout` and waits for the acknowledgement before sending again.

When a store write fails, the worker reports the exception through Laravel's exception handler and sends an error acknowledgement. The worker forwards standard output and standard error from stores and listeners to the server's standard error. Keep the server's stderr drained and avoid large volumes of output from listeners and stores. A full stderr pipe blocks the worker, and it stalls the server whenever the server itself writes there: error reports, loop-lag warnings, and a log channel that writes to stderr. The worker sends acknowledgements on descriptor 3. Long-lived processes launched from a listener or store inherit the worker's open descriptors, including that pipe. Murmur detects the worker's exit by polling the process, so an inherited copy does not hide it, but such a process keeps writing to the server's standard error for as long as it runs. If the worker exits during serving, Murmur reports its exit code or signal once and stops both features until the server restarts. The server keeps accepting connections.

On graceful shutdown, the server stops scheduling snapshots and lets the worker finish a pending write. With metrics persistence alone, the server sends SIGTERM after one second if the worker is still running. With lifecycle events enabled, the worker has until `server.shutdown_grace` from the start of shutdown. Murmur escalates to SIGKILL 200 ms after SIGTERM if the worker is still running. Readers ignore snapshots when their age reaches the TTL. Use a TTL greater than the interval and keep the server and application clocks synchronized.

The worker requires Linux or macOS, `proc_open()`, a POSIX `sh`, an Artisan entry point that resolves to an absolute path, and PHP built without `--enable-sigchild`. It runs the server's PHP binary with its default configuration. `murmur:serve` exits with a one-line error when startup preflight fails. With `pcntl` and `posix`, the worker checks for parent death while processing messages when PHP can dispatch signals. Without both extensions, an orphaned worker exits on end-of-input once its current operation returns.

```php
use Arttecs\Murmur\Facades\Murmur;

$nodes = Murmur::metrics();
$totals = Murmur::metricTotals();
```

`Murmur::metrics()` returns fresh snapshots keyed and sorted by node name. Each contains the Unix timestamp `recorded_at` and a `samples` list. The values belong to one server process and are as old as its timestamp. `Murmur::metricTotals()` sums fresh counters and gauges across nodes except `murmur_uptime_seconds`. Keys use Prometheus-style series names, such as `murmur_publish_requests_total{status="202"}`, or the bare metric name for an unlabeled series. Both methods throw `Arttecs\Murmur\Exceptions\MetricsStoreNotConfigured` when storing is disabled.

```bash
php artisan murmur:status
php artisan murmur:status --json --node=edge-1:8080
php artisan murmur:forget-metrics edge-1:8080
php artisan murmur:forget-metrics
```

`murmur:status` shows the snapshot age, open connections, topics, events sent, errors, and memory per node, followed by a totals row. Use `--json` for the snapshots and totals as JSON, and `--node` to limit both to one node. The command exits with status 1 if the store is disabled or no fresh snapshots match. `murmur:forget-metrics` removes the named node or clears all stale snapshots when no name is supplied. Use it to remove stale database rows or Redis hash fields that remain after their snapshots have aged out.

## Metric names

| Metric | Type | Labels | Meaning |
| --- | --- | --- | --- |
| `murmur_subscription_changes_total` | counter | `status` | Responses from the live change handler by HTTP status. |
| `murmur_subscription_changes_served_total` | counter | `path` | Change responses handled locally (`local`), answered by another node (`relay`), or left without a usable relay answer (`unanswered`). Early rejections, including relay rate limits, are counted only by status. |
| `murmur_relay_healthy` | gauge | — | Present when a relay is configured and live subscriptions are enabled. 1 when it can receive messages, 0 otherwise. |
| `murmur_relay_timeouts_total` | counter | — | Relay requests whose reply deadline elapsed. |
| `murmur_presence_joins_total` | counter | — | Successful presence entry joins on this node. |
| `murmur_presence_leaves_total` | counter | — | Successful presence entry removals on this node. |
| `murmur_presence_failures_total` | counter | `reason` | Presence failures labeled `full`, `unavailable`, or `churn` when snapshot reconciliation exceeds the transition bound. |
| `murmur_presence_entries` | gauge | — | Presence entries held by this node. Present when a presence tracker is active, as with presence enabled on the HTTP or Redis driver. |
| `murmur_whispers_total` | counter | `status` | Responses from the enabled handler. Labels are `202`, `400`, `401`, `403`, `404`, `409`, `413`, `429`, and `503`. |
| `murmur_whispers_delivered_total` | counter | — | Whisper frames delivered to subscribers. |
| `murmur_whispers_dropped_total` | counter | `reason` | Drops labeled `stale`, `publish`, `budget`, `slow`, or `unauthenticated`. |
| `murmur_connections_opened_total` | counter | — | SSE connections accepted. |
| `murmur_connections_closed_total` | counter | — | SSE connections that ended. |
| `murmur_connections_rejected_total` | counter | `status` | SSE requests rejected by HTTP status. |
| `murmur_slow_consumers_total` | counter | — | Connections closed after exceeding the output buffer limit or after a presence snapshot queue makes no progress for 60 seconds. |
| `murmur_events_received_total` | counter | — | Events delivered by the event log to the hub. |
| `murmur_events_sent_total` | counter | — | Live and replayed event frames written to connections. |
| `murmur_bytes_sent_total` | counter | — | Bytes of SSE output written to connections. |
| `murmur_replays_total` | counter | — | Connections that requested replay with a cursor. |
| `murmur_replay_failures_total` | counter | — | Subscriptions whose tail sample, replay query, or initial release failed. |
| `murmur_replayed_events_total` | counter | — | Event frames written from replay. |
| `murmur_gaps_total` | counter | — | Murmur gap frames written to connections. |
| `murmur_publish_requests_total` | counter | `status` | HTTP publish responses by status. |
| `murmur_event_loop_lag_exceeded_total` | counter | — | Lag measurements, taken every 100 ms, above `server.loop_lag_threshold_ms`. |
| `murmur_lifecycle_dropped_total` | counter | — | Lifecycle records discarded or left unacknowledged when the worker stops. Unacknowledged records were already counted as sent and are counted here too, even if some of their listeners ran. |
| `murmur_lifecycle_sent_total` | counter | — | Lifecycle records handed to the worker. A record still awaiting acknowledgement when the worker stops also counts as dropped. |
| `murmur_errors_total` | counter | — | Errors reported, including rate-limited reports. |
| `murmur_gc_collected_cycles_total` | counter | — | Reference cycles freed by the scheduled collections in `murmur:serve`. |
| `murmur_connections` | gauge | — | Open SSE connections. |
| `murmur_sockets` | gauge | — | Accepted TCP sockets currently open. |
| `murmur_topics` | gauge | — | Topics with at least one subscriber. |
| `murmur_uptime_seconds` | gauge | — | Seconds since the server started listening. |
| `murmur_memory_bytes` | gauge | — | Bytes of memory allocated by PHP. |
| `murmur_memory_peak_bytes` | gauge | — | Peak bytes of memory allocated by PHP. |
| `murmur_event_loop_lag_seconds` | gauge | — | Largest event loop timer delay in seconds over the last ten measurements, taken every 100 ms, or zero before the first ten. |
