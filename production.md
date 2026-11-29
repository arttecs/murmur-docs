# Running in production

Run the Murmur SSE server in production behind nginx with buffering disabled, readiness probes, graceful shutdown, and process supervision.

## Reverse proxy and network access

Run Murmur behind a reverse proxy. The server accepts requests without an `Origin` header and requests whose origin matches `MURMUR_PUBLIC_URL`, even with the default empty origin allowlist. To serve a browser application from another origin, set `MURMUR_ALLOWED_ORIGINS` to its scheme, host, and non-default port, with no trailing slash. Write internationalised hosts in punycode. The server canonicalizes numeric ports and bracketed IPv6 literals, so `[::1]` and `[0:0:0:0:0:0:0:1]` match. Requests from other origins outside the allowlist receive 403. Use `*` only when every origin should be allowed.

> [!WARNING]
> Keep `POST /publish` on a trusted network. A signed request is replayable within the default 60-second timestamp tolerance.

[Server-Sent Events](./server-sent-events.md#what-to-plan-for) describes what a proxy must do for a stream, including HTTP/2. Review the [deployment controls](./security.md#deployment-controls) before exposing the server.

## Event loops and connection limits

Without `ext-uv`, `ext-ev`, or `ext-event`, ReactPHP uses `stream_select()` and is limited to about 1000 sockets. `murmur:serve` prints a startup notice for this backend and refuses to start when `server.max_sockets` exceeds 1000. The defaults cap SSE connections at 900 and accepted sockets at 1000. To scale further, install one of the extensions and raise `ulimit -n` before increasing the connection and socket limits. Prefer `ext-ev` or `ext-uv`: in the package's benchmark with 10,000 idle connections, `ext-event` kept using CPU and accepted new connections more slowly, while the other two stayed idle.

The limits are listed under [server settings](./configuration.md#server). To serve more connections than one node can hold, add nodes with the [Redis driver](./redis.md).

> [!NOTE]
> `react/event-loop` 1.6.0 calls `@uv_timer_stop()` on one-shot timers that have already fired, and `ext-uv` (seen with 0.3.1) raises a notice that the `@` operator silences. Pest's printer still lists suppressed notices, so test runs on `ext-uv` report them even though they pass. The same extension lets a timer cancelled after it is due still run. Murmur ignores those callbacks and repeats periodic work with one-shot timers, so the suppressed notice is raised on every heartbeat, lag sample, and worker tick.

With [tab sharing](./javascript.md#share-one-connection-between-tabs), one active group generally uses one SSE connection instead of one per subscribed tab. Size `server.max_connections` for active groups, unshared clients and independent streams, and allow up to two connections per group while a replaced leader’s stream is still open. If the replaced leader was frozen before its `freeze` handler could run, its stream can stay open until the tab runs again or the browser drops it. Browser-facing HTTP/2 or HTTP/3 at the proxy removes the six-connection HTTP/1.1 limit even without sharing. Sharing can still reduce upstream connections, file descriptor use, and per-stream buffers when users open many tabs.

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

## Presence and client events across workers

With the Redis driver, `murmur:serve --workers=N` uses the same Redis presence store across workers. Use matching presence limits and leave grace on every worker and node. Check the full stream key, payload limit, and Redis permissions before enabling [Redis presence](./redis.md#presence). For [client events](./redis.md#client-events), keep node clocks synchronized and allow `POST` and `OPTIONS` on `/sse/whisper` through the proxy. Whisper budgets apply per process, with additional limits per stream and per sending node.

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

Proxy GET, POST and OPTIONS on `/sse` and POST and OPTIONS on `/sse/subscriptions` to Murmur. With client events enabled, also proxy POST and OPTIONS on `/sse/whisper`. Disable stream response buffering and set the proxy idle timeout above `MURMUR_HEARTBEAT` so heartbeats keep quiet streams open. Murmur's [CORS preflight](./wire-protocol.md#cors) allows only `Authorization`, `Content-Type`, and `Last-Event-ID`. If cross-origin requests add other headers through `streamFetch`, answer `OPTIONS` at the proxy. Preserve the `Authorization` header for live changes and whispers when forwarding requests. Set `MURMUR_PUBLIC_URL` to the external base URL. With the `http` driver, point `MURMUR_PUBLISH_URL` at the internal server address.

> [!WARNING]
> The `token` and `connection` parameters travel in the `/sse` query string for GET requests. Exclude that query string from proxy and load balancer logs and traces. Avoid logging `X-Socket-ID` on Laravel requests as well.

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

Add a location for live changes.

```nginx
location = /sse/subscriptions {
    access_log off;
    proxy_pass http://127.0.0.1:8080;
}
```

When client events are enabled, proxy `POST` and `OPTIONS` on the whisper path.

```nginx
location = /sse/whisper {
    access_log off;
    proxy_pass http://127.0.0.1:8080;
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
