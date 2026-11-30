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

Create a client with your Murmur server's SSE endpoint. Public, private, and presence channels share one connection, which keeps the page within the browser's [connection limit](./server-sent-events.md#what-to-plan-for).

```js
import { Murmur } from '@arttecs/murmur'

const murmur = new Murmur({ url: 'https://events.example.com/sse' })

const news = murmur.channel('news')
news.listen('.updated', data => console.log(data))

murmur.private('orders.42')
  .listen('OrderShipped', data => console.log(data))
```

`channel('news')` subscribes to `news` and `private('orders.42')` subscribes to `private-orders.42`. Each callback receives the event payload for its channel.

Joining or leaving a channel updates the open stream when live changes are available, and otherwise reconnects with the current topics and replay cursor. `news.stopListening('.updated')` removes the callbacks for that event. `murmur.leave('orders.42')` leaves channels joined under that name. `murmur.close()` closes the channel connection and all streams created by the client, and cancels their retries.

## Presence channels

Join with the same [authorization configuration](./javascript-authorization.md) as for private channels. The Laravel endpoint issues a [signed member token](./presence-channels.md).

```js
const room = murmur.presence('room')
room.here(members => console.log(members))
  .joining(member => console.log('joined', member))
  .leaving(member => console.log('left', member))
  .presenceError(({ reason }) => console.log(reason))

const current = room.members()
```

Members have a string `id` and optional `info`. Until the first complete snapshot, `members()` returns an empty array. The first snapshot fires `here`. A handler registered after initialization receives a copy of the current list on a microtask. Subsequent snapshots and live transitions emit `joining` and `leaving` for changes. Updated info for an existing ID emits `leaving` with the old member, followed by `joining` with the new member.

`presenceError` reports `full` when the member limit blocks a join and `unavailable` when the server needs to retry. Both preserve the current list. A server without member tracking reports `unsupported` once per channel instance. Ordinary broadcasts continue, and the last list stays frozen until a capable server sends a snapshot. Use `murmur.leave('room')` to leave all variants of that channel name and clear the presence list and retained transitions.

## Event names

The default namespace is `App.Events`. The client resolves `OrderShipped` to `App\Events\OrderShipped`, converting namespace dots to backslashes. Set `namespace` to use a different namespace. Prefix an event name with a dot to use the literal name. For example, `.updated` listens for `updated`.

Laravel Echo converts dots in relative class names such as `Sub.Event` to namespace separators. Murmur applies the configured namespace prefix and preserves those dots. To listen for a class in the `Sub` sub-namespace, pass `'Sub\\Event'` in JavaScript.

## Connection events

Use `murmur.on(event, callback)` to listen for these client events. It returns a function that removes the listener.

- `connected` fires when the shared stream opens.
- `attached` fires each time the server confirms attachment, after tail sampling and any replay on that connection. Register the listener before joining channels if you need the first notification.
- `disconnected` fires when a shared transport or authorization attempt fails and enters backoff, or when the page lifecycle suspends an open stream. Leaving the last channel, having every topic denied, exceeding the URL budget, and closing the client do not fire this event.
- `unauthorized` fires as `(status, channelName)` for each denied private or presence channel. The name omits the `private-` or `presence-` prefix. Register `error(callback)` on the channel to receive its numeric authorization denial status.
- `error` receives an `Error` if the EventSource URL exceeds the request budget, the fetch opening request receives 400 or 413, or the server announces an unexpected protocol. The first protocol mismatch is reported once and the client continues.
- `gap` fires when the server reports a gap in [replay](./wire-protocol.md#replay). Refresh any state that depends on the missing events.

## Send and receive whispers

On a private or presence channel, register a listener and send after attachment.

```js
room.listenForWhisper('typing', (data, { member }) => {
  console.log(data, member)
})
const accepted = await room.whisper('typing', { active: true })
room.stopListeningForWhisper('typing')
```

`member` is the sender's signed member ID when supplied by the server. The native client adds `client-` only when absent. Ordinary listeners and whisper listeners receive their respective frames even when they use the same wire name.

`whisper()` resolves to `true` for HTTP 202, and to `false` when the capability is absent, the send fails, or a newer payload supersedes the pending one. Each channel and event name can have one request in flight and one pending payload. A failed send keeps the stream open. On public channels `whisper()` and `listenForWhisper()` throw `TypeError`.

Both transports use the [whisper endpoint](./wire-protocol.md#send-a-whisper). Whispers refresh stream activity and are excluded from `stats().events`.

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

When the stream announces a control credential and fetch is available, the client joins and leaves on the open stream. A join is confirmed once the server accepts it and the stream cursor reaches the position in the reply, if one was supplied. If a membership change cannot be applied live, the client reconnects with the desired channels. After an origin refusal, or two failed live change requests in a row, the client stops making live changes and reconnects for each change instead. Leaving the last channel closes the connection. See [change subscriptions](./wire-protocol.md#change-subscriptions).

On reconnect attempts with a cursor, the client sends a pending topic as `fresh` until the server acknowledges it with `murmur.attached`. A fresh topic starts strictly after the sampled log tail. After attachment, the topic participates in ordinary replay and can receive retained events from an outage. Pending joins are tracked by wire topic, so leaving one alias preserves attachment while another alias remains joined.

### Connections without a cursor

A cursorless connection skips replay of stored history. Before the attach marker, it can receive events the server dispatched while sampling the log tail. With Redis, that can include events published shortly before the request. Matching events published after you receive the marker are delivered while the subscription remains active, subject to sender exclusion and any reported history loss.

## Reconnection

The first retry uses `retryMs` as its base delay. For consecutive failures after the first, the base delay doubles up to `maxRetryMs`. Each retry adds random jitter of up to `retryJitter` times its base delay. The attach marker resets the retry sequence. A stream that opens and then ends before attachment counts as a failed attempt. Native EventSource handles SSE `retry:` hints internally, so Murmur's replacement connections use the configured retry settings.

Each retry opens a new stream with the current cursor, credentials, and pending joins. If the stream ends before the attach marker, the retry uses the client's backoff and the unacknowledged joins remain pending. A numbered attach marker or a numbered heartbeat after attachment replaces the saved cursor even when its ID is lower. Heartbeats stay out of application callbacks and event counts.

### Transport selection

The shared connection uses `transport: 'auto'` by default. It starts with fetch when fetch, ReadableStream, TextDecoder, and AbortController are available. Supplying an `EventSource` constructor makes auto mode use EventSource. Set `transport: 'fetch'` or `transport: 'eventsource'` to select explicitly. Independent streams opened with `murmur.stream(url)` use EventSource.

In auto mode, a 404, 405, or explicit origin refusal when opening fetch falls back to EventSource when available. If the EventSource URL exceeds the budget, the client reports `error` and `failed` instead. The client can read an origin refusal only on same-origin requests; a cross-origin refusal looks like a network failure. An initial network or stream opening failure can also try EventSource if the URL fits. Auto mode can switch back to fetch on a later attempt when EventSource announces the `post` capability. A 400 or 413 opening a fetch stream stops the attempt and reports an error. For live changes, the client waits on 429, can retry a stale revision or refresh an invalid token, and reconnects when it cannot apply a required membership change.

### Stream liveness

Heartbeats and received stream events reset the inactivity deadline. The default watchdog is twice the advertised heartbeat interval plus five seconds. It also applies to independent streams. Against older servers that omit `heartbeat`, the automatic watchdog stays off. A numeric `heartbeatTimeoutMs` enables it there too, but idle SSE comments do not reset it and quiet streams can reconnect.

The shared connection checks its activity when the browser comes online, the document becomes visible, or it receives `pageshow` or document `resume`. On network recovery, a server that advertises its interval can be checked after one interval plus five seconds, or after the configured timeout if it is longer. These signals can skip local backoff while still honoring a server `Retry-After` delay up to `maxRetryMs`. Entering the back/forward cache suspends the stream. Restoring the page reopens it with the retained subscriptions and replay cursor. A numeric `closeWhenHiddenMs` also suspends the shared stream after that long hidden, and it reopens when visible. When sharing across tabs, the delay starts when all participating tabs are hidden.

## Share one connection between tabs

Browsers typically allow six HTTP/1.1 connections per origin. Each tab with its own Murmur client can hold one connection open. Set `shareAcrossTabs: true` to let tabs share one stream.

```js
import { Murmur } from '@arttecs/murmur'

const murmur = new Murmur({
  url: 'https://events.example.com/sse',
  authEndpoint: '/broadcasting/auth',
  shareAcrossTabs: true,
})
```

Sharing requires a browser document with Web Locks and BroadcastChannel. Web Locks is available only in secure contexts. When sharing is unavailable, each client opens its own stream. Tabs must be on the same origin. Workers and the independent streams opened by `murmur.stream(url)` are outside the group.

Murmur derives the default key from the resolved stream URL, the resolved auth endpoint (`null` if omitted), and the namespace. The derived key ignores all other options, including `auth` headers, `authorizer`, and bearer tokens. The leader’s options apply to the whole group. If tabs on the same origin can use different credentials, set a per-user key such as `shareAcrossTabs: { key: 'account-123' }`. Use distinct keys for different authorization contexts and keep credentials out of the key. See [security](./security.md#shared-browser-connections).

One tab acts as leader and subscribes to the union of the group's topics. It authorizes private and presence topics with its own credentials, renews tokens, changes subscriptions, and posts whispers. It shares frames and subscription outcomes with followers. Each tab keeps its own listeners, presence roster, and replay cursor. After the server accepts a whisper, the leader also delivers it locally to the other tabs. This local delivery has no member metadata.

### Leader takeover

Another tab can take over when the leader closes, crashes, or suspends on a document `freeze` event or on entry to the back/forward cache. A follower probes a silent leader after `heartbeatTimeoutMs`. By default it waits twice the announced heartbeat interval plus five seconds, or five seconds when no interval is known. If the leader stays silent for a further 100 to 349 milliseconds, a follower can take over. Set `heartbeatTimeoutMs: false` to disable this watchdog. A frozen leader may keep its old stream open until it runs again or the browser closes it. The replacement retries like any new connection if the server is at capacity.

On takeover the leader allows 150 milliseconds to collect peer cursors, then opens a stream from the oldest available cursor among participating tabs. The server can replay retained events within its replay limits. Each tab discards numbered frames at or before its own cursor. The leader carries forward recorded authorization denials for topics still wanted, unless reauthorization was requested during the handoff. Tabs keep their rosters during the handoff and receive presence state from the replacement stream. A self-excluded event published just before takeover can reach the acting tab on replay if that tab had yet to advance its cursor past the event. The exclusion names the previous connection ID.

### Tabs that disappear or return

Each participating tab holds its own Web Lock. The leader checks the locks about once per second and again at takeover to remove vanished peers. With lock enumeration, delayed background timers do not make a tab expire. Without enumeration, tabs announce about once per second and expire after more than eight seconds of silence if last seen visible, or 90 seconds if last seen hidden. Browser timer throttling can also delay a background leader's watchdog. A visible follower can still probe and replace a silent leader.

A returning tab can catch up from the leader's buffer of up to 256 numbered frames and 512 KiB of estimated frame data. If its cursor is outside the available history or the leader stopped covering one of its topics, only that tab receives a `gap` notification and can refetch its data. Whispers have no replay.

With browser lifecycle handling enabled, `closeWhenHiddenMs` suspends the group stream only after all participating tabs have been hidden for the configured delay. It resumes when a tab becomes visible. Tabs entering the back/forward cache leave the group temporarily and rejoin on restore with their retained subscriptions and cursors.

## Sender exclusion

`murmur.socketId()` returns a socket ID based on the connection ID announced by Murmur. It returns `undefined` before the first connection ID is available. The same leader reuses its connection ID across reconnects. A replacement leader opens a stream with a new ID.

When sharing is active, `socketId()` carries the tab suffix once the group’s stream announces `tab-exclusion`. Until that announcement, including after a leader change, any available socket ID is the bare connection ID. Laravel’s `toOthers()` skips only the acting tab with a suffixed ID and every tab of the matching stream with a bare ID. Older servers never announce this capability.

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
| `authorizer` | `Authorizer` | `undefined` | Function that issues one or more tokens for private or presence topics in place of the built-in request. |
| `namespace` | `string` | `'App.Events'` | Dotted namespace for unqualified channel event names. |
| `retryMs` | `number` | `3000` | Base delay before the first retry, in milliseconds. Must be finite and greater than zero. |
| `maxRetryMs` | `number` | `30000`, or `retryMs` when that is larger | Cap on the base retry delay before jitter, in milliseconds. Must be finite and at least `retryMs`. |
| `retryJitter` | `number` | `0.25` | Maximum fraction of the base delay added as random jitter on each retry. Must be finite and between 0 and 1, inclusive. Set to `0` to disable jitter. |
| `tokenRefreshMarginSeconds` | `number` | `30` | Remaining lifetime a cached token must exceed to be reused, in seconds. Must be finite and non-negative. |
| `streamMaxFailures` | `number` | `8` | Consecutive attempts without attachment or replay progress before an independent stream expires. Must be an integer of at least 1. |
| `fetch` | `typeof fetch` | `globalThis.fetch` | Fetch implementation for the built-in authorization request. |
| `transport` | `'auto' \| 'fetch' \| 'eventsource'` | `'auto'` | Transport for the shared stream. |
| `streamFetch` | `typeof fetch` | `globalThis.fetch` | Fetch implementation for streaming and live subscription requests. Murmur's preflight allows `Authorization`, `Content-Type`, and `Last-Event-ID`. For extra headers or credentialed cross-origin requests, [configure CORS at the proxy](./reverse-proxies.md#credentialed-cors-and-extra-headers). |
| `subscriptionTimeoutMs` | `number` | `5000` | Positive, finite timeout in milliseconds for a live change request. |
| `heartbeatTimeoutMs` | `number \| false` | Twice the advertised heartbeat plus 5 seconds | Set a positive, finite inactivity timeout in milliseconds, or use `false` to disable staleness-based reconnects. |
| `shareAcrossTabs` | `boolean \| { key?: string }` | `false` | Share one channel stream across same-origin tabs. |
| `closeWhenHiddenMs` | `number \| false` | `false` | Set a positive, finite delay in milliseconds before suspending the shared connection while hidden. |
| `lifecycle` | `false` | Enabled | Set to `false` to disable browser network and page lifecycle handling. `closeWhenHiddenMs` then has no effect. |
| `EventSource` | `typeof EventSource` | `globalThis.EventSource` | Constructor used for the shared connection and independent streams. |
| `withCredentials` | `boolean` | `false` | Set to `true` to include cross-origin credentials on shared stream and live change requests and to set `withCredentials` on independent streams. |

## Statistics

`murmur.stats()` returns a fresh `MurmurStats` snapshot. Without tab sharing, cumulative counters survive reconnects. When sharing is active, the counters, `connected`, and `lastEventAt` describe the group and come from the current leader’s internal client. They start fresh on takeover. Closing the client clears the live state and preserves the final counters, connection ID, replay cursor, and event timestamp.

| Field | Type | Meaning |
| --- | --- | --- |
| `connected` | `boolean` | Whether the shared connection is open. |
| `connections` | `number` | How many times the shared connection opened. |
| `disconnections` | `number` | Shared connection failures that enter backoff and unexpected drops. |
| `events` | `number` | Valid data envelopes received on a listened-to shared event name and passed to channel dispatch, once per received event. |
| `subscriptionChanges` | `number` | Live change requests sent, including retries. |
| `subscriptionFallbacks` | `number` | Live change failures that triggered a reconnect. |
| `staleReconnects` | `number` | Shared reconnects triggered by inactivity. |
| `gaps` | `number` | `murmur.gap` signals received on the shared connection. |
| `tokenRequests` | `number` | Authorization attempts, including custom authorizer calls and attempts cancelled before completing. Reusing a cached token skips the request. |
| `tokenFailures` | `number` | Authorization attempts that failed before cancellation, including invalid token responses. An accepted partial grant is a successful request. |
| `channels` | `number` | Currently joined channels. |
| `presenceChannels` | `number` | Currently joined presence channels. |
| `streams` | `number` | Independent streams that have started and have yet to close, including streams waiting to retry. |
| `lastEventId` | `string \| undefined` | Shared replay cursor. It tracks IDs from attach markers, listened-to data events, and numbered heartbeats after attachment. |
| `sharing` | `off`, `unsupported`, `leader`, or `follower` | Whether tab sharing is disabled, unavailable, or active in the given role. |
| `tabs` | `number \| undefined` | Group size including the leader. Only present on the leader. |
| `connectionId` | `string \| undefined` | The most recently announced ID of the shared connection. |
| `lastEventAt` | `number \| undefined` | `Date.now()` when the last valid shared data event was received. |

```js
murmur.on('disconnected', () => {
  const { disconnections, lastEventAt } = murmur.stats()
  console.log({ disconnections, lastEventAt })
})
```

For private channels, see [JavaScript authorization](./javascript-authorization.md). For independent connections, see [streams](./streams.md). If your application already uses Laravel Echo, use the [Echo connector](./laravel-echo.md).
