# Laravel event streams and Murmur

Compare Laravel's built-in event streams with Murmur: worker usage, event fan-out, replay after a reconnect, and when each one is the right tool.

## How Laravel serves a stream

Laravel can answer a request with an [SSE](./server-sent-events.md) response through `response()->eventStream()`. The route runs a generator and writes one event for each value it yields.

```php
Route::get('/orders/{order}/status', function (Order $order) {
    return response()->eventStream(function () use ($order) {
        while (true) {
            yield $order->refresh()->status;

            sleep(2);
        }
    });
});
```

The stream is a response like any other, so it lasts exactly as long as the request that produces it. That is a good fit for a short stream bound to one request, such as the text of one generated answer. It becomes a constraint when the stream is a subscription that stays open while the user keeps the page open.

## What a long-lived stream costs

### Each stream holds a worker

PHP-FPM gives each request a worker process for its whole lifetime, and a pool has a fixed number of them (`pm.max_children`). A request that streams for an hour holds its worker for an hour. Laravel Octane changes how workers boot, not this: an Octane worker also serves one request at a time.

A pool of 20 workers with 20 open streams has no worker left for the next page view, form submission, or API call. Those requests wait in the listen queue until a stream ends or they time out. Each held worker also keeps its memory and any database connection the request opened.

Capacity for streams and capacity for regular requests come from the same pool, so every subscriber takes away from the application's ability to answer everyone else.

### Each stream finds its own events

A worker serving a stream cannot be handed an event by another request. It has to look for new data itself, usually by polling the database or cache in a loop, as in the example above. Every open stream repeats that query on every iteration, whether or not anything changed. The polling interval is also the delivery delay.

### A reconnect starts over

`eventStream()` writes `event` and `data` lines and no `id`. The browser therefore reconnects without a `Last-Event-ID`, and the route runs again from the top. Events published while the client was offline are lost unless your application stores them and works out where each client stopped.

### Request limits apply to the stream

PHP's `max_execution_time`, PHP-FPM's `request_terminate_timeout`, and the proxy's read timeout are tuned for requests that finish quickly. Any of them can end a stream early, so review them for the stream's route.

PHP notices a closed connection only when it writes to it. A loop that waits for data without writing keeps its worker after the user has left, until the next write.

## What Murmur changes

Murmur moves subscriptions out of the request cycle. One long-running event-loop process holds every connection, and Laravel publishes to it and returns.

| | Laravel event stream | Murmur |
| --- | --- | --- |
| Process holding the connection | One PHP-FPM or Octane worker per stream | One event-loop process for all streams |
| Web workers used by subscribers | One each, until the stream ends | None |
| Connection limit | The size of the worker pool | `server.max_connections`, 900 by default and higher with an [event loop extension](./production.md#event-loops-and-connection-limits) |
| How an event reaches a stream | Each stream polls or blocks on its own source | Laravel publishes once and the server writes to every subscriber of the topic |
| Delivery delay | Up to the polling interval | Written when the event is published |
| Reconnect | The route runs again with no cursor | [Replay](./wire-protocol.md#replay) from the last event ID, with a gap signal when history was lost |
| Private data | Whatever the route's middleware allows | [Private channels](./private-channels.md) authorized by Laravel, with a signed token per channel |
| Scaling out | More workers | More Murmur nodes sharing [Redis Streams](./redis.md) |
| Laravel broadcasting and Echo | Not involved | A `murmur` [broadcast connection](./broadcasting.md) and an [Echo connector](./laravel-echo.md) |
| Moving parts | None beyond the application | A second process to [run and supervise](./production.md) |

The cost of a subscriber changes from one worker to one socket and its buffers in a shared process. The number of people watching no longer affects how many requests your application can answer.

## Which one to use

Use `response()->eventStream()` when the stream belongs to a single request, ends within seconds or a few minutes, and few of them run at once. Nothing extra has to be deployed.

Use Murmur when subscriptions outlive a request:

- Many users keep a page open and wait for events.
- The same event goes to many subscribers.
- Clients must catch up on what they missed after a drop.
- Work continues in a queued job and reports progress to the browser. A Murmur [stream](./streams.md) lets the job publish while the browser listens, with no worker held in between.

For features where browsers also send messages, such as presence and typing indicators, see [presence channels](./presence-channels.md) and [client events](./laravel-echo.md#client-events).
