# Running in production

Run the Murmur SSE server in production behind nginx with buffering disabled, readiness probes, graceful shutdown, and process supervision.

## Reverse proxy and network access

Run Murmur behind a reverse proxy. The default empty origin allowlist serves requests that omit the `Origin` header, including typical same-origin EventSource requests. To serve a browser application from another origin, set `MURMUR_ALLOWED_ORIGINS` to its scheme, host, and non-default port, with no trailing slash. Write internationalised hosts in punycode. The server canonicalizes numeric ports and bracketed IPv6 literals, so `[::1]` and `[0:0:0:0:0:0:0:1]` match. Requests with an unlisted origin receive 403. Use `*` only when every origin should be allowed.

> [!WARNING]
> Keep `POST /publish` on a trusted network. A signed request is replayable within the default 60-second timestamp tolerance.

[Server-Sent Events](./server-sent-events.md#what-to-plan-for) describes what a proxy must do for a stream, including HTTP/2. Review the [deployment controls](./security.md#deployment-controls) before exposing the server.

## Event loops and connection limits

Without `ext-uv`, `ext-ev`, or `ext-event`, ReactPHP uses `stream_select()` and is limited to about 1000 sockets. `murmur:serve` prints a startup notice for this backend and refuses to start when `server.max_sockets` exceeds 1000. The defaults cap SSE connections at 900 and accepted sockets at 1000. To scale further, install one of the extensions and raise `ulimit -n` before increasing the connection and socket limits. Prefer `ext-ev` or `ext-uv`: in the package's benchmark with 10,000 idle connections, `ext-event` kept using CPU and accepted new connections more slowly, while the other two stayed idle.

The limits are listed under [server settings](./configuration.md#server). To serve more connections than one node can hold, add nodes with the [Redis driver](./redis.md).

> [!NOTE]
> `react/event-loop` 1.6.0 calls `@uv_timer_stop()` on one-shot timers that have already fired, and `ext-uv` (seen with 0.3.1) raises a notice that the `@` operator silences. Pest's printer still lists suppressed notices, so test runs on `ext-uv` report them even though they pass. The same extension lets a timer cancelled after it is due still run. Murmur ignores those callbacks and repeats periodic work with one-shot timers, so the suppressed notice is raised on every heartbeat, lag sample, and worker tick.

## Connection bursts

After a deploy or a network interruption, many clients reconnect within the same second. Connections wait in the kernel's listen queue until the server accepts them, and a full queue makes clients retry after a delay of a second or more.

`server.backlog` sets the size of that queue and defaults to 4096. The kernel caps the value at `net.core.somaxconn` on Linux and `kern.ipc.somaxconn` on macOS, so raise that limit as well when you increase the backlog. A reverse proxy in front of Murmur has a listen queue of its own.

```sh
sysctl -w net.core.somaxconn=4096
```

Clients that reconnect with a cursor [replay](./wire-protocol.md#replay) what they missed. With the `http` driver, the server finds those events through a per-topic index, so the cost of a reconnect depends on the events the client missed and not on the size of the log.

## Cycle collection

PHP's automatic cycle collector scans the objects of every open connection each time it runs. With thousands of connections, each run pauses the event loop and delays delivery, while the server's own code leaves no reference cycles to collect.

`murmur:serve` therefore disables the automatic collector and collects cycles every `server.gc_interval` seconds, 300 by default. Set `MURMUR_GC_INTERVAL=0` to keep PHP's automatic collector.

A custom authorizer, driver, or log listener that runs in the server process can create cycles, which then stay in memory until the next collection. Watch [`murmur_gc_collected_cycles_total`](./metrics.md#metric-names): a counter that keeps growing means some code in the process creates cycles, and a shorter interval bounds the memory they hold.

## Several workers on one port

One PHP process uses one CPU core. To use more, start several server processes on the same port:

```bash
php artisan murmur:serve --workers=4
```

Set `MURMUR_WORKERS` to configure it without the option. The value ranges from 1 to 64 and defaults to 1. A supervisor process starts the workers, restarts one that exits or stops responding, forwards `SIGTERM` and `SIGINT` for a graceful shutdown, and exits with an error if no worker becomes ready within 60 seconds. Keep running one `murmur:serve` under your process manager: it now manages the workers itself.

Several workers require `ext-pcntl` and a fixed port. On Linux the kernel balances new connections between the workers. Other operating systems accept the option but do not balance connections, so use it there only for development.

Size the limits per process. `server.max_connections`, `server.max_sockets`, and `server.max_buffer_bytes` apply to each worker, so four workers with the default limit accept up to 3,600 SSE connections. The presence member limit is the exception on the `http` driver: the supervisor enforces it across all workers. When a worker exits, the supervisor releases its presence members in batches instead of waiting for the leave grace period. Until released, they stay in member lists and count toward the limit. PHP options passed on the command line with `php -d` do not reach the workers. Set `memory_limit` and extensions such as `ext-ev` in `php.ini`.

Both drivers support several workers:

| Driver | How workers share events | Notes |
| --- | --- | --- |
| `redis` | Every worker reads the same Redis stream. | Live subscription changes need a subscription relay, as with [several nodes](./redis.md). Presence and client events work across workers. |
| `http` | The supervisor assigns event IDs and replicates each publish to every worker. | Every worker keeps a full copy of the retained history, so memory for `server.log_size` events is used once per worker. Presence and client events work across workers through the supervisor. Client events stay on one host, including when an application relay is configured, and a worker that falls behind misses them instead of delaying the others. |

With metrics snapshots or the lifecycle worker enabled, each worker reports as `<node>:<index>`.

In the package's benchmark on one machine, with 12,000 subscribers on one topic receiving 30 events per second, a single process delivered with a median latency of 0.4 to 0.8 seconds on the `redis` driver and fell behind on the `http` driver. Four workers delivered with a median latency under 20 ms and a 99th percentile under 55 ms. Eight workers reached a median of 12 ms and a 99th percentile of 20 ms. Measure with your own payloads and hardware before sizing.

## Health and readiness

Use `GET /health` for liveness. It returns HTTP 200 with `"status":"ok"` and the current number of SSE subscriptions in `connections`. Use `GET /ready` to decide where to route new subscriptions. It returns HTTP 200 with `{"status":"ready"}` while the listener and live log are ready, and 503 with `{"status":"unavailable"}` when the live log is unavailable or the server is draining. A Redis-backed server starts listening after it can resolve its starting cursor.

For counters and gauges, see [metrics](./metrics.md). The responses are specified in [probes and graceful shutdown](./wire-protocol.md#probes-and-graceful-shutdown).

## Containers and Kubernetes

For Kubernetes, bind to an address reachable from the kubelet, such as `MURMUR_HOST=0.0.0.0`, and configure a readiness probe on the Murmur container.

```yaml
readinessProbe:
  httpGet:
    path: /ready
    port: 8080
```

The package development checks include a [Docker smoke test](https://github.com/arttecs/murmur/blob/main/tests/Docker/smoke.sh).

## Graceful shutdown

With `ext-pcntl` enabled in CLI PHP, `SIGTERM` and `SIGINT` stop new TCP connections and start graceful shutdown. Existing SSE streams finish at evenly spaced intervals across `MURMUR_SHUTDOWN_SPREAD`, 2 seconds by default. Each receives a final SSE `retry:` hint between `MURMUR_RETRY_MS` and twice that value. Set the spread to zero to end streams together. Keep it below `MURMUR_SHUTDOWN_GRACE`, which defaults to 5 seconds and bounds how long remaining sockets can stay open.

## Nginx

Proxy `/sse` to Murmur and disable buffering so events reach subscribers as they arrive. Set `MURMUR_PUBLIC_URL` to the external base URL. With the `http` driver, point `MURMUR_PUBLISH_URL` at the internal server address.

> [!WARNING]
> The `token` and `connection` parameters travel in the `/sse` query string. Exclude that query string from proxy and load balancer logs and traces. Avoid logging `X-Socket-ID` on Laravel requests as well.

```nginx {2,6}
location = /sse {
    access_log off;
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

## Supervisor

Run `murmur:serve` under Supervisor to start it at boot and restart it after an exit. Adjust the paths and application user for your deployment.

```ini
[program:murmur]
directory=/var/www/app
command=/usr/bin/php artisan murmur:serve
user=www-data
autostart=true
autorestart=true
stopsignal=TERM
redirect_stderr=true
stdout_logfile=/var/log/murmur.log
```

## Logging

Set `MURMUR_LOG_CHANNEL` to a Laravel log channel to receive server delivery errors and informational messages when the server starts listening and when graceful shutdown begins and ends. Choose a fast local channel such as stderr, a file, or syslog because the server writes inside its event loop. Listeners of Laravel's `MessageLogged` event run inside the loop as well, so they must not perform network requests either. `murmur:serve` exits with an error when the channel is not defined in `logging.channels`. A channel that writes to stderr shares the process's standard error with the worker, so keep that stream drained: a reader that stops reading blocks every write to it, including the server's own.

Delivery errors go to PHP's error log by default and fall back to it if the configured logger throws. Murmur rate-limits these messages to one per second and includes the number of suppressed errors in the next message. Redis reader connection transitions use PHP's error log.

When the event loop timer runs late by more than `MURMUR_LOOP_LAG_THRESHOLD_MS`, Murmur warns through the configured log channel or through PHP's error log. Warnings show the delay in milliseconds and are limited to one every ten seconds per server. The breach counter records every measurement above the threshold.
