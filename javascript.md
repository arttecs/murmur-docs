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

Create a client with your Murmur server's SSE endpoint. Public and private channels share one connection, which keeps the page within the browser's [connection limit](./server-sent-events.md#what-to-plan-for).

```js
import { Murmur } from '@arttecs/murmur'

const murmur = new Murmur({ url: 'https://events.example.com/sse' })

const news = murmur.channel('news')
news.listen('.updated', data => console.log(data))

murmur.private('orders.42')
  .listen('OrderShipped', data => console.log(data))
```

`channel('news')` subscribes to `news` and `private('orders.42')` subscribes to `private-orders.42`. Each callback receives the event payload for its channel.

Joining or leaving a channel rebuilds the shared connection with the current topics and replay cursor. `news.stopListening('.updated')` removes the callbacks for that event. `murmur.leave('orders.42')` leaves channels joined under that name. `murmur.close()` closes the channel connection and all streams created by the client, and cancels their retries.

## Event names

The default namespace is `App.Events`. The client resolves `OrderShipped` to `App\Events\OrderShipped`, converting namespace dots to backslashes. Set `namespace` to use a different namespace. Prefix an event name with a dot to use the literal name. For example, `.updated` listens for `updated`.

Laravel Echo converts dots in relative class names such as `Sub.Event` to namespace separators. Murmur applies the configured namespace prefix and preserves those dots. To listen for a class in the `Sub` sub-namespace, pass `'Sub\\Event'` in JavaScript.

## Client events

Use `murmur.on(event, callback)` to listen for these client events. It returns a function that removes the listener.

- `connected` fires when the shared EventSource opens.
- `attached` fires each time the server confirms attachment, after tail sampling and any replay on that connection. Register the listener before joining channels if you need the first notification.
- `disconnected` fires when a shared transport or authorization attempt fails and enters backoff. Leaving the last channel, having every topic denied, exceeding the URL budget, and closing the client do not fire this event.
- `unauthorized` fires as `(status, channelName)` for each denied private channel. The name is the one passed to `murmur.private()`. Register `murmur.private(name).error(callback)` to receive the numeric status for just that channel.
- `error` receives an `Error` if the shared subscription URL exceeds the request budget or the server announces an unexpected protocol. The first protocol mismatch is reported once and the client continues.
- `gap` fires when the server reports a gap in [replay](./wire-protocol.md#replay). Refresh any state that depends on the missing events.

## Attachment and replay

The client keeps the replay cursor and sends it on every reconnect, so events published during an outage arrive when the connection returns. Your application handles two signals.

- `attached` confirms that the subscription is live. Fetch initial state after it, so that no event falls between the fetch and the subscription.
- `gap` reports that part of the history is no longer retained. Fetch the state again.

```js
murmur.on('attached', () => loadOrders())
murmur.on('gap', () => loadOrders())

murmur.private('orders.42').listen('OrderShipped', order => updateOrder(order))
```

`attached` also fires after each reconnect. The frames and cursor rules behind both signals are specified in the [replay protocol](./wire-protocol.md#replay).

### Channels joined on an open connection

On attempts with a cursor, the client sends a pending topic as `fresh` until the server acknowledges it with `murmur.attached`. A fresh topic starts strictly after the sampled log tail. After attachment, the topic participates in ordinary replay and can receive retained events from an outage. Pending joins are tracked by wire topic, so leaving one alias preserves attachment while another alias remains joined.

### Connections without a cursor

A cursorless connection skips replay of stored history. Before the attach marker, it can receive events the server dispatched while sampling the log tail. With Redis, that can include events published shortly before the request. Matching events published after you receive the marker are delivered while the subscription remains active, subject to sender exclusion and any reported history loss.

## Reconnection

The first retry uses `retryMs` as its base delay. For consecutive failures after the first, the base delay doubles up to `maxRetryMs`. Each retry adds random jitter of up to `retryJitter` times its base delay. The attach marker resets the retry sequence. An EventSource that opens and then ends before attachment counts as a failed attempt. Native EventSource handles SSE `retry:` hints internally, so Murmur's replacement connections use the configured retry settings.

Each retry opens a new EventSource with the current cursor, credentials, and pending joins. If the stream ends before the attach marker, the retry uses the client's backoff and the unacknowledged joins remain pending. A numbered attach marker or a numbered heartbeat after attachment replaces the saved cursor even when its ID is lower. Heartbeats stay out of application callbacks and event counts.

## Sender exclusion

`murmur.socketId()` returns the shared connection ID announced by Murmur. It returns `undefined` until that first announcement, which follows the EventSource open event. The client reuses the ID across reconnects.

Send the ID as `X-Socket-ID` on Laravel requests that broadcast with [`toOthers()`](./broadcasting.md#exclude-the-sender). Once the ID is available, use either of these forms.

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

For private channels, see [JavaScript authorization](./javascript-authorization.md). For independent connections, see [streams](./streams.md). If your application already uses Laravel Echo, use the [Echo connector](./laravel-echo.md).
