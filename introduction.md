# Introduction

Murmur delivers Laravel events over Server-Sent Events (SSE) from a separate ReactPHP process, with private channels and replay on reconnect.

Murmur is a ReactPHP Server-Sent Events (SSE) server with a Laravel bridge. An SSE subscription can stay open for minutes or hours. When Laravel serves the stream directly through PHP-FPM, that connection holds a worker for its lifetime. Murmur keeps subscriptions in a separate, long-running process. Laravel publishes events over HTTP or Redis and continues serving requests with its workers available.

## What Murmur provides

- **No held workers.** Subscriptions live in one event-loop process; PHP-FPM and Octane workers stay free.
- **Laravel broadcasting.** A `murmur` broadcaster, private channels authorized by Laravel's own `/broadcasting/auth`, `toOthers()`, and a [Laravel Echo connector](./laravel-echo.md).
- **Replay on reconnect.** Clients resume from their last event ID, and are told when history was lost.
- **Scales out.** Redis Streams share events and history across any number of Murmur nodes.
- **Closed by default.** Signed publishing, an empty origin allowlist, no metrics route, and optional features off until enabled.
- **Observable.** Health and readiness endpoints, Prometheus-format metrics, optional persisted snapshots, and connection lifecycle events.

## Choose a starting point

- [Install Murmur](./installation.md) and [open a local subscription](./quick-start.md).
- [Use the JavaScript client](./javascript.md) or the [Laravel Echo connector](./laravel-echo.md).
- [Migrate from Laravel Reverb](./migrate-from-reverb.md) or read the [wire protocol](./wire-protocol.md).

## Package and license

Murmur is released under the [MIT License](https://github.com/arttecs/murmur/blob/main/LICENSE).
