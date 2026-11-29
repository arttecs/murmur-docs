# Introduction

Murmur delivers Laravel events over Server-Sent Events (SSE) from a separate ReactPHP process, with private and presence channels and replay on reconnect.

Murmur is a ReactPHP Server-Sent Events (SSE) server with a Laravel bridge. An SSE subscription can stay open for minutes or hours. When Laravel serves the stream directly through PHP-FPM, that connection holds a worker for its lifetime. Murmur keeps subscriptions in a separate, long-running process. Laravel publishes events over HTTP or Redis and continues serving requests with its workers available.

## What Murmur provides

- **[No held workers.](./laravel-event-streams.md)** Subscriptions live in one event-loop process; PHP-FPM and Octane workers stay free.
- **[Laravel broadcasting.](./broadcasting.md)** A `murmur` broadcaster, [private channels](./private-channels.md) authorized by Laravel's own `/broadcasting/auth`, `toOthers()`, and a [Laravel Echo connector](./laravel-echo.md).
- **[Replay on reconnect.](./wire-protocol.md#replay)** Clients resume from their last event ID, and are told when history was lost.
- **[Scales out.](./redis.md)** Redis Streams share events and history across any number of Murmur nodes.
- **[Closed by default.](./security.md)** Signed publishing, an empty origin allowlist, no metrics route, and optional features off until enabled.
- **[Observable.](./metrics.md)** [Health and readiness endpoints](./production.md#health-and-readiness), Prometheus-format metrics, optional persisted snapshots, and connection [lifecycle events](./lifecycle.md).

## Choose a starting point

- Learn [how Server-Sent Events work](./server-sent-events.md) and how Murmur compares with [Laravel's built-in event streams](./laravel-event-streams.md).
- [Install Murmur](./installation.md) and [open a local subscription](./quick-start.md).
- [Broadcast Laravel events](./broadcasting.md) or publish to a [stream](./streams.md).
- [Use the JavaScript client](./javascript.md) or the [Laravel Echo connector](./laravel-echo.md).
- [Run Murmur alongside Laravel Reverb](./reverb.md), or [migrate from Reverb](./migrate-from-reverb.md) to a single server.
- Prepare for [production](./production.md) and look up settings in the [configuration reference](./configuration.md).
- Read the [wire protocol](./wire-protocol.md).

## Package and license

Murmur is released under the [MIT License](https://github.com/arttecs/murmur/blob/main/LICENSE).
