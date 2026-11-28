# Lifecycle events

Enable best-effort Laravel events for authorized SSE connections that open or close, and configure how the Murmur worker delivers batches.

## Enable lifecycle events

Set `MURMUR_LIFECYCLE_EVENTS=true` on each Murmur server and restart it. Laravel dispatches `Arttecs\Murmur\Events\ConnectionOpened` when an authorized SSE connection joins the hub and `Arttecs\Murmur\Events\ConnectionClosed` when it closes. Rejected subscriptions emit no lifecycle events. If initial replay fails, the server records an open followed by a close with reason `error`, even though the browser never received `murmur.attached`.

The settings are listed under [lifecycle worker](./configuration.md#lifecycle-worker). Lifecycle events do not provide presence channels. See [what belongs on Reverb](./reverb.md#what-belongs-on-reverb).

## Event fields and identity

Both events expose the 32-character lowercase hex `connectionId`, the `node` (`MURMUR_NODE` or `hostname:port`), the subscribed `topics`, and the server's `occurredAt` Unix timestamp in seconds. Topics are the exact wire names in valid UTF-8, including any `private-` prefixes. The close event also includes `durationSeconds` and `reason`.

> [!WARNING]
> **Topics in lifecycle events are client-supplied and untrusted.** Any anonymous client can choose public topic names up to the per-connection topic limit, with up to 200 bytes per name. Names are valid UTF-8 without ASCII control characters, ASCII whitespace, or commas. They can still contain bidirectional controls, zero-width characters, Unicode line and paragraph separators, and a byte-order mark. Use parameterized storage operations and escape topic names for the output context. When identity matters, act only on private topics your application authorized.

A client supplies its connection ID or adopts the one the server announces, then can reuse it across reconnects. Several streams can share the same ID, and the server accepts any well-formed ID from any client without authenticating it. A reconnect's open event can arrive before the previous stream's close event because the server may discover a dead TCP connection only on a later write. Presence or cleanup keyed on the ID alone can remove a still-active stream or be triggered by another client using the same ID. If you track presence, count open streams per `(node, connectionId)` and allow for missing events. Derive identity from application data, such as a private topic the user was authorized to subscribe to.

| Close reason | Meaning |
| --- | --- |
| `client` | The peer disconnected. |
| `expired` | The subscription grant expired. |
| `slow_consumer` | The connection exceeded a backpressure limit. |
| `shutdown` | The server ended the stream during shutdown or closed the connection directly. |
| `error` | Replay or another server-side stream operation failed. |

Laravel also dispatches `Arttecs\Murmur\Events\SubscriptionsChanged` when the topic set of an attached stream changes. It exposes `connectionId`, `node`, `added` and `removed` lists of full topic names, and `occurredAt` in Unix seconds. Renewing tokens without a topic change emits no event. The same best-effort delivery rules apply.

## Listen for connection events

Use queued Laravel listeners for slow work. The example assumes an asynchronous queue connection and a running Laravel queue worker. A `sync` queue connection runs the handler in Murmur's worker and still holds its slot. Put the listener in `app/Listeners` to use Laravel's event discovery. If discovery is disabled, import the event and listener classes and register them in your application's service provider with `Event::listen(ConnectionOpened::class, RecordConnectionOpened::class)`.

```php
namespace App\Listeners;

use Arttecs\Murmur\Events\ConnectionOpened;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Support\Facades\Log;

class RecordConnectionOpened implements ShouldQueue
{
    public function handle(ConnectionOpened $event): void
    {
        Log::info('Murmur connection opened.', [
            'connection_id' => $event->connectionId,
            'node' => $event->node,
        ]);
    }
}
```

## Delivery and shutdown

Murmur attempts delivery in the server's recorded order and hands each batch to the worker at most once. Batches are capped by both `lifecycle.batch` and the worker's 1 MiB input limit. The worker drops malformed records individually and reports their count through Laravel's exception handler. If a listener throws, the worker continues with the next event. It reports the first exception in each failed batch through Laravel's exception handler and writes one summary with the count of failed events. The listener's queue applies its own execution order and retry policy.

Use the events for best-effort notifications and a durable audit log for auditing. Buffer overflow drops the oldest records, and worker death and shutdown can also lose events. On shutdown the server keeps sending batches while streams drain, then flushes the remaining queue as each acknowledgement arrives. When the queue is empty, it closes the worker's input. The server counts queued and unacknowledged records as dropped if the shutdown deadline arrives or the worker exits unexpectedly. Records already handed to the worker without an acknowledgement count in both `murmur_lifecycle_sent_total` and `murmur_lifecycle_dropped_total`. Some of those events may already have reached listeners. Murmur logs the number of records discarded at shutdown.

## Capacity and worker behavior

Lifecycle events use the same [worker and platform requirements as metrics persistence](./metrics.md#store-snapshots-for-laravel) and work with or without a metrics store. The worker accepts one batch or snapshot at a time. When a full batch is waiting and the worker is idle, the server schedules a flush on the next loop tick. Full batches can also follow each acknowledgement, alternating with due snapshots when both are ready. Smaller batches normally wait for the next lifecycle interval.

Sustained throughput is limited by how quickly the worker's listeners finish and acknowledge batches. Bursts that exceed `lifecycle.buffer` waiting records between acknowledgements drop the oldest records first and increment `murmur_lifecycle_dropped_total`. Size the buffer for the peak number of records expected during the slowest acknowledgement, including time spent writing metrics. Increase `lifecycle.batch` to amortize per-message overhead, keeping it at or below the buffer and allowing enough time for listeners to process a batch. A slow listener delays both later batches and metrics snapshots. If a listener never returns, the server reports one acknowledgement timeout and both kinds of recording stop until the server restarts. The SSE server continues serving while the worker is busy.
