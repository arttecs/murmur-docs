# Streams

Publish named events to one topic with the Murmur stream API and consume them from JavaScript on an independent Server-Sent Events connection.

## Create a stream in Laravel

Use a stream to send named events to a single topic. `url()` returns the subscription URL with a replay cursor and, for a `private-` topic, a topic-scoped token. Check access in your application before passing a private stream URL to a user.

```php
use Arttecs\Murmur\Facades\Murmur;

$stream = Murmur::stream('private-chat.42');
$url = $stream->url();

$stream->emit('token', ['text' => 'Hello']);
$stream->close();
```

Pass `$url` to the subscriber. `emit()` publishes an event, and `close()` publishes a `murmur.end` event that the subscriber can use to close its connection. You can also publish directly with `Murmur::publish('news', 'updated', $data)`.

A stream suits work that outlives the request that started it, such as a queued job. [Laravel event streams and Murmur](./laravel-event-streams.md#which-one-to-use) compares it with `response()->eventStream()`. Assert emitted events in tests with [`Murmur::fake()`](./testing.md).

> [!WARNING]
> Use a distinct topic for each stream run. Reusing a topic can replay the previous run's end marker to the next subscriber. Event names starting with `murmur.` are reserved for the protocol.

## Consume a stream in the browser

Pass the subscription URL returned by Laravel's `$stream->url()` to `murmur.stream(url)` on a [JavaScript client](./javascript.md). Each stream opens its own connection.

```js
const stream = murmur.stream(subscriptionUrl)
  .on('token', data => console.log(data))
  .on('end', () => console.log('Stream finished'))
  .on('gap', () => console.log('Some events are missing'))
  .on('expired', () => console.log('Stream stopped after repeated failures'))
```

Stream event names are literal, and callbacks receive the event payload. The names `end`, `gap`, and `expired` are reserved for the control callbacks, so a server event with one of those names cannot be consumed through a stream. The `end`, `gap`, and `expired` callbacks take no arguments.

- `end` fires when the server sends `murmur.end`. The stream closes permanently.
- `gap` fires when the server sends `murmur.gap` to signal [missing events](./wire-protocol.md#replay).
- `expired` fires and the stream closes after `maxFailures` consecutive attempts that end without attachment or replay progress. A replayed event that advances the cursor resets the expiry count. Retry backoff keeps growing until the attach marker. A drop after attachment starts a new retry sequence and leaves the full allowance of eight attempts by default. A private stream URL carries a fixed token, so retries keep using that token.

With the defaults and immediate failures, expiry takes 135–168.75 seconds when the first connection never attaches, or 165–206.25 seconds after an attached connection drops. These ranges include the client retry delays and jitter. Time spent waiting for connections to open or fail adds to the total. Set `streamMaxFailures` on the client or `maxFailures` on an individual stream to change the number of attempts. Tune `retryMs`, `maxRetryMs`, and `retryJitter` to change the delay between attempts.

Pass `StreamOptions` as the optional second argument to `murmur.stream(url, options)`. Each field is an optional number and follows the validation rules of its client default.

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `retryMs` | `number` | Client's `retryMs` | Base delay before the first retry in milliseconds. |
| `maxRetryMs` | `number` | Client's `maxRetryMs`, or this stream's `retryMs` when that is larger | Cap on the base retry delay before jitter, in milliseconds. Must be at least this stream's `retryMs`. |
| `retryJitter` | `number` | Client's `retryJitter` | Maximum jitter fraction on each retry. |
| `maxFailures` | `number` | Client's `streamMaxFailures` | Limit on consecutive attempts without attachment or replay progress for this stream. |

The first connection uses the URL as supplied. On reconnect, the client updates only the `lastEventId` query parameter. The read-only `stream.lastEventId` starts with the URL's valid cursor, if present, and tracks IDs from listened-to events, attach markers, and numbered heartbeats after attachment. It is `undefined` when the stream has no cursor and remains readable after the stream closes.

To resume after `expired`, get a subscription URL for the same stream from your application and replace its `lastEventId` query parameter with the saved cursor. A fresh URL also provides a fresh token for a private stream. Pass the updated URL to `murmur.stream()` and register the listeners on the new stream. A new EventSource starts without a `Last-Event-ID` header. If a custom transport sends a valid `Last-Event-ID` header, the server gives it precedence over the query parameter.

```js
function consumeStream(subscriptionUrl, lastEventId) {
  const url = new URL(subscriptionUrl, window.location.href)
  if (lastEventId !== undefined) {
    url.searchParams.set('lastEventId', lastEventId)
  }

  const stream = murmur.stream(url.href)
    .on('token', data => console.log(data))
    .on('gap', () => console.log('Some events are missing'))

  stream.on('expired', async () => {
    try {
      consumeStream(await getSubscriptionUrl(), stream.lastEventId)
    } catch (error) {
      console.error('Could not resume the stream', error)
    }
  })
  return stream
}

consumeStream(await getSubscriptionUrl())
```

This example resumes every time the stream expires, without a limit. Add your own limit or delay if the application should eventually give up.

Call `stream.close()` to stop the stream and cancel any pending retry.
