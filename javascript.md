# JavaScript client

Subscribe to public and private Laravel channels with the Murmur JavaScript client and configure SSE reconnection, replay, and error handling.

## Install the client

Install the ESM-only package with npm.

```sh group="Browser client" tab="Murmur client"
npm install @arttecs/murmur
```

```sh group="Browser client" tab="Laravel Echo"
npm install @arttecs/murmur laravel-echo@^2.6.3
```

## Channels

Create a client with your Murmur server's SSE endpoint. Public and private channels share one connection.

```js
import { Murmur } from '@arttecs/murmur'

const murmur = new Murmur({ url: 'https://events.example.com/sse' })

const news = murmur.channel('news')
news.listen('.updated', data => console.log(data))

murmur.private('orders.42')
  .listen('OrderShipped', data => console.log(data))
```

`channel('news')` subscribes to `news` and `private('orders.42')` subscribes to `private-orders.42`. Each callback receives the event payload for its channel.

Joining or leaving a channel rebuilds the shared connection with the current topics and replay cursor. On attempts with a cursor, the client sends a pending topic as `fresh` until the server acknowledges it with `murmur.attached`. A fresh topic starts strictly after the sampled log tail. After attachment, the topic participates in ordinary replay and can receive retained events from an outage. Pending joins are tracked by wire topic, so leaving one alias preserves attachment while another alias remains joined.

A cursorless connection skips replay of stored history. Before the attach marker, it can receive events the server dispatched while sampling the log tail. With Redis, that can include events published shortly before the request. Wait for `attached` before fetching initial state. Matching events published after you receive the marker are delivered while the subscription remains active, subject to sender exclusion and any reported history loss.

Each retry opens a new EventSource with the current cursor, credentials, and pending joins. If the stream ends before the attach marker, the retry uses the client's backoff and the unacknowledged joins remain pending. A numbered attach marker or a numbered heartbeat after attachment replaces the saved cursor even when its ID is lower. Heartbeats stay out of application callbacks and event counts.

The default namespace is `App.Events`. The client resolves `OrderShipped` to `App\Events\OrderShipped`, converting namespace dots to backslashes. Set `namespace` to use a different namespace. Prefix an event name with a dot to use the literal name. For example, `.updated` listens for `updated`.

Laravel Echo converts dots in relative class names such as `Sub.Event` to namespace separators. Murmur applies the configured namespace prefix and preserves those dots. To listen for a class in the `Sub` sub-namespace, pass `'Sub\\Event'` in JavaScript.

Use `murmur.on(event, callback)` to listen for these client events. It returns a function that removes the listener.

- `connected` fires when the shared EventSource opens.
- `attached` fires each time the server confirms attachment, after tail sampling and any replay on that connection. Register the listener before joining channels if you need the first notification.
- `disconnected` fires when a shared transport or authorization attempt fails and enters backoff. Leaving the last channel, having every topic denied, exceeding the URL budget, and closing the client do not fire this event.
- `unauthorized` fires as `(status, channelName)` for each denied private channel. The name is the one passed to `murmur.private()`. Register `murmur.private(name).error(callback)` to receive the numeric status for just that channel.
- `error` receives an `Error` if the shared subscription URL exceeds the request budget or the server announces an unexpected protocol. The first protocol mismatch is reported once and the client continues.
- `gap` fires when the server reports a gap in replay. Refresh any state that depends on the missing events.

The first retry uses `retryMs` as its base delay. For consecutive failures after the first, the base delay doubles up to `maxRetryMs`. Each retry adds random jitter of up to `retryJitter` times its base delay. The attach marker resets the retry sequence. An EventSource that opens and then ends before attachment counts as a failed attempt. Native EventSource handles SSE `retry:` hints internally, so Murmur's replacement connections use the configured retry settings.

`news.stopListening('.updated')` removes the callbacks for that event. `murmur.leave('orders.42')` leaves channels joined under that name. `murmur.close()` closes the channel connection and all streams created by the client, and cancels their retries.

## Attachment and replay

The SSE server sends `retry:` and `murmur.connected` before any events. Replay and some live events on a cursorless connection can arrive before `murmur.attached`. The attach marker has `data: {}` and typically carries the sampled log tail as its ID. A numbered marker updates the cursor, even when it corrects a cursor ahead of the log. Wait for the marker before fetching initial state or invoking subscribed callbacks.

When adding topics, include them as a comma-separated `fresh` query value on the request that adds them. Fresh topics start after the sampled tail and existing topics replay from the cursor. Once you receive `murmur.attached` on that connection, reconnect with the latest cursor if available and omit the acknowledged topics from `fresh`. If the stream drops before the marker arrives, send the unacknowledged topics in `fresh` again. The server evaluates `fresh` per request, so a client that uses it must build its URL for each attempt and take over reconnection from native `EventSource`. See the [replay protocol](./wire-protocol.md#replay).

## Sender exclusion

`murmur.socketId()` returns the shared connection ID announced by Murmur. It returns `undefined` until that first announcement, which follows the EventSource open event. The client reuses the ID across reconnects.

Send the ID as `X-Socket-ID` on Laravel requests that broadcast with `toOthers()`. Once the ID is available, use either of these forms.

```js group="HTTP client" tab="Fetch"
fetch('/orders/42/ship', { method: 'POST', headers: { 'X-Socket-ID': murmur.socketId() ?? '' } })
```

```js group="HTTP client" tab="axios"
axios.post('/orders/42/ship', {}, { headers: { 'X-Socket-ID': murmur.socketId() ?? '' } })
```

## Options

Pass these options to `new Murmur(options)`.

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `url` | `string` | Required | SSE endpoint for the shared channel connection. |
| `authEndpoint` | `string` | `'/broadcasting/auth'` | Endpoint used by the built-in authorization request. |
| `auth` | `AuthOptions` | `undefined` | Headers and credentials for the built-in authorization request. |
| `authorizer` | `Authorizer` | `undefined` | Function that issues one or more tokens for private topics in place of the built-in request. |
| `namespace` | `string` | `'App.Events'` | Dotted namespace for unqualified channel event names. |
| `retryMs` | `number` | `3000` | Base delay before the first retry, in milliseconds. Must be finite and greater than zero. |
| `maxRetryMs` | `number` | `30000`, or `retryMs` when that is larger | Cap on the base retry delay before jitter, in milliseconds. Must be finite and at least `retryMs`. |
| `retryJitter` | `number` | `0.25` | Maximum fraction of the base delay added as random jitter on each retry. Must be finite and between 0 and 1, inclusive. Set to `0` to disable jitter. |
| `tokenRefreshMarginSeconds` | `number` | `30` | Remaining lifetime a cached token must exceed to be reused, in seconds. Must be finite and non-negative. |
| `streamMaxFailures` | `number` | `8` | Consecutive attempts without attachment or replay progress before an independent stream expires. Must be an integer of at least 1. |
| `fetch` | `typeof fetch` | `globalThis.fetch` | Fetch implementation for the built-in authorization request. |
| `EventSource` | `typeof EventSource` | `globalThis.EventSource` | Constructor used for the shared connection and independent streams. |
| `withCredentials` | `boolean` | `false` | Set to `true` to pass `{ withCredentials: true }` to `EventSource` for the shared connection and streams. |

## Statistics

`murmur.stats()` returns a fresh `MurmurStats` snapshot. Cumulative counters survive reconnects. Closing the client clears the live state and preserves the final counters, connection ID, replay cursor, and event timestamp.

| Field | Type | Meaning |
| --- | --- | --- |
| `connected` | `boolean` | Whether the shared connection is open. |
| `connections` | `number` | How many times the shared connection opened. |
| `disconnections` | `number` | Shared connection failures that enter backoff and unexpected drops. |
| `events` | `number` | Valid data envelopes received on a listened-to shared event name and passed to channel dispatch, once per received event. |
| `gaps` | `number` | `murmur.gap` signals received on the shared connection. |
| `tokenRequests` | `number` | Authorization attempts, including custom authorizer calls and attempts cancelled before completing. Reusing a cached token skips the request. |
| `tokenFailures` | `number` | Authorization attempts that failed before cancellation, including invalid token responses. An accepted partial grant is a successful request. |
| `channels` | `number` | Currently joined channels. |
| `streams` | `number` | Independent streams that have started and have yet to close, including streams waiting to retry. |
| `lastEventId` | `string \| undefined` | Shared replay cursor. It tracks IDs from attach markers, listened-to data events, and numbered heartbeats after attachment. |
| `connectionId` | `string \| undefined` | The most recently announced ID of the shared connection. |
| `lastEventAt` | `number \| undefined` | `Date.now()` when the last valid shared data event was received. |

```js
murmur.on('disconnected', () => {
  const { disconnections, lastEventAt } = murmur.stats()
  console.log({ disconnections, lastEventAt })
})
```

For private channels, see [JavaScript authorization](./javascript-authorization.md). For independent connections, see [streams](./streams.md).
