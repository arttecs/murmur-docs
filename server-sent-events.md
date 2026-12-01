# Server-Sent Events

Learn how Server-Sent Events work, how browsers reconnect and resume a stream, and when SSE fits better than WebSockets or polling.

## What SSE is

Server-Sent Events (SSE) is a web standard for pushing events from a server to a client over one long-lived HTTP response. The client sends an ordinary `GET` request. The server answers with `Content-Type: text/event-stream` and keeps the response open, writing an event whenever it has one.

The stream flows in one direction, from server to client. When the client needs to send something, it makes a regular HTTP request to your application, with the same routes, middleware, and validation as the rest of your API.

Because SSE is plain HTTP, it passes through the proxies, load balancers, TLS termination, and authentication you already run. There is no protocol upgrade.

## The stream format

A stream is UTF-8 text. Each event is a group of `field: value` lines ended by a blank line.

```text
retry: 3000

id: 1710000000000-2
event: updated
data: {"topic":"news","data":{"title":"New release"}}

: ping

```

| Field | Meaning |
| --- | --- |
| `data` | The payload. Several `data` lines in one event are joined with a newline. |
| `event` | The event name. An event without a name is delivered as `message`. |
| `id` | The event's position in the stream. The client remembers the last one it received. |
| `retry` | How many milliseconds the client should wait before reconnecting. |
| `:` | A comment. Clients ignore it, so servers use it to keep an idle connection open. |

Payloads are text. Send binary data as a URL or encode it. Murmur wraps every published payload in a JSON envelope with its topic, as described in the [wire protocol](./wire-protocol.md#frames).

## Reconnecting and resuming

Browsers consume a stream through the `EventSource` API. When the connection drops, the browser reconnects by itself after the `retry` delay. It adds a `Last-Event-ID` request header carrying the last `id` it saw.

That header is what makes a stream resumable. A server that keeps a history of recent events can replay everything after that ID. A server that keeps no history can only resume live delivery, and whatever was published during the outage is lost.

Murmur keeps a bounded history, replays it on reconnect, and sends a `murmur.gap` event when the requested history is no longer available. See [replay](./wire-protocol.md#replay).

## What to plan for

- **`EventSource` cannot set request headers.** A bearer token cannot travel in `Authorization`. EventSource sends Murmur subscription tokens in the query string. The fetch transport sends them in a JSON body. Keep both out of proxy logs. See [subscribe with tokens](./private-channels.md#subscribe-with-tokens) and [proxy logging guidance](./reverse-proxies.md#logging-and-client-ips).
- **Browsers typically allow six HTTP/1.1 connections per origin.** Every open stream uses one slot in the browser’s pool for that origin. Serve the stream over HTTP/2 or HTTP/3 at the proxy to multiplex streams without that limit. The Murmur client uses one connection across channels and can also [share it across tabs](./javascript.md#share-one-connection-between-tabs).
- **Some proxies buffer responses.** Buffering can delay events. Use a [reverse proxy recipe](./reverse-proxies.md) that flushes the stream as events arrive.
- **Idle connections get closed.** Proxies and load balancers drop connections that stay silent. Murmur sends a heartbeat every 20 seconds by default. Keep `MURMUR_HEARTBEAT` below your proxy's idle timeout.
- **The server keeps every stream open.** What one open stream costs depends on the server's concurrency model. See [Laravel event streams and Murmur](./laravel-event-streams.md).

## SSE, WebSockets, and polling

| | SSE | WebSockets | Polling |
| --- | --- | --- | --- |
| Direction | Server to client | Both directions | Client asks, server answers |
| Transport | A regular HTTP response | A separate protocol after an HTTP upgrade | Repeated HTTP requests |
| Reconnection | Built into the browser | Implemented by the client library | Not applicable |
| Resume after a drop | `Last-Event-ID`, when the server keeps history | Depends on the protocol on top | Depends on the application |
| Client to server | Regular HTTP requests | Messages on the same connection | Regular HTTP requests |
| Payload | UTF-8 text | Text and binary | Any |
| Delay | Delivered as published | Delivered as published | Up to one polling interval |

Choose SSE when the server is the one talking. Notifications, order and job status, live feeds, dashboards, and streamed responses all fit, and messages from the client stay ordinary requests that Laravel authorizes like any other.

Use Murmur’s opt-in [client events](./laravel-echo.md#client-events) for occasional messages such as typing indicators on private and presence channels. Choose WebSockets when frequent updates, such as shared cursor movement, need a persistent bidirectional connection. [Murmur and Laravel Reverb](./reverb.md) shows how to run both in one application.

Polling is enough when updates are rare and a delay of one interval is acceptable.
