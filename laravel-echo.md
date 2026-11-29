# Laravel Echo connector

Configure Laravel Echo to receive public and private broadcasts and notifications over SSE through the Murmur connector.

## Install and connect

Install Murmur and Laravel Echo 2.6.3 or a later 2.x release.

```sh group="Browser client" tab="Laravel Echo"
npm install @arttecs/murmur laravel-echo@^2.6.3
```

```sh group="Browser client" tab="Murmur client"
npm install @arttecs/murmur
```

Pass `MurmurConnector` as the Echo broadcaster.

```js
import Echo from 'laravel-echo'
import { MurmurConnector } from '@arttecs/murmur/echo'

const echo = new Echo({
  broadcaster: MurmurConnector,
  url: 'https://events.example.com/sse',
  authEndpoint: '/broadcasting/auth',
})

echo.private('orders.1')
  .listen('OrderShipped', event => console.log(event))
```

The connector receives events from the `murmur` [broadcast connection](./broadcasting.md) and requests tokens from `authEndpoint` for private and presence channels. [Private channels](./private-channels.md) · [Presence channels](./presence-channels.md)

## Connector options

| Echo option | Murmur behavior |
| --- | --- |
| `broadcaster` | Set to `MurmurConnector` to use SSE. |
| `url` | Required SSE endpoint. |
| `authEndpoint` | Private token endpoint. Defaults to `/broadcasting/auth`. |
| `auth.headers`, `auth.credentials` | Headers and Fetch credential mode for the token request. |
| `csrfToken` | CSRF token to use when `window.Laravel.csrfToken` is empty or absent. |
| `bearerToken` | A non-empty token sets `Authorization: Bearer <token>`, replacing any supplied authorization header. |
| `authorizer` | Replaces the built-in token request. Accepts private and presence wire topic names and an abort signal. |
| `withCredentials` | Sends browser credentials with SSE requests. |
| `namespace` | Defaults to `App.Events`. Set to `false` to omit the prefix. |
| `transport`, `streamFetch`, `subscriptionTimeoutMs` | Select and configure the shared transport and live changes as in the [standalone client](./javascript.md#options). |
| `heartbeatTimeoutMs`, `closeWhenHiddenMs`, `lifecycle` | Configure the watchdog and page lifecycle as in the [standalone client](./javascript.md#stream-liveness). |
| `retryMs`, `maxRetryMs`, `retryJitter` | Control the retry delay with the same defaults as the [standalone client](./javascript.md#options). |
| `tokenRefreshMarginSeconds` | Controls when a cached private token needs refreshing. |
| `streamMaxFailures` | Sets the failure limit for independent streams opened on the underlying client. |
| `fetch`, `EventSource` | Override the Fetch implementation for token requests and the EventSource constructor for SSE. |

The built-in token request uses Murmur's JSON and CSRF cookie conventions. For each built-in token request, the connector resolves `X-CSRF-TOKEN` from the first non-empty value among `window.Laravel.csrfToken`, the `csrfToken` option, and the `content` attribute of `<meta name="csrf-token">`. That value overrides a supplied `X-CSRF-TOKEN` header. After a 419, refresh the application's CSRF token and call `echo.connector.murmur.reauthorize(name)` with the private channel name. A custom `authorizer` handles its own headers. Echo 2.6.3's TypeScript declarations specify static authorization headers. To pass a header provider or set `auth.credentials`, build a `MurmurConnectorOptions` value and cast the Echo options. [Authorization options](./javascript-authorization.md#authorization)

```ts
import Echo, { type EchoOptions } from 'laravel-echo'
import { MurmurConnector, type MurmurConnectorOptions } from '@arttecs/murmur/echo'

const options: MurmurConnectorOptions = {
  url: 'https://events.example.com/sse',
  auth: { credentials: 'omit', headers: () => ({ Authorization: `Bearer ${currentToken()}` }) },
}

const echo = new Echo<'function'>({ broadcaster: MurmurConnector, ...options } as EchoOptions<'function'>)
```

## Channels and listeners

Laravel Echo 2.6.3's axios, Vue, jQuery, and Turbo interceptors send the current socket ID as `X-Socket-ID` once it is available. Pass `shareAcrossTabs: true` or `shareAcrossTabs: { key: 'account-123' }` to Echo to [share the channel stream across tabs](./javascript.md#share-one-connection-between-tabs). When sharing is active, `echo.socketId()` includes the local tab suffix once the group’s stream announces `tab-exclusion`. After a leader change, it returns the bare connection ID until the replacement stream announces the capability. When using a custom fetch interceptor, read it on each request to use the current leader's connection ID. Before the first announcement, `echo.socketId()` returns an empty string. The first three interceptors skip the header in that case, while Turbo sends an empty header value.

Public, private, and presence channels and Laravel broadcast notifications share one SSE connection. Event names follow Echo's formatter. For example, `Sub.OrderShipped` resolves to `App\Events\Sub\OrderShipped`, while `.order.shipped` listens for the literal `order.shipped`. An initial backslash also marks a literal event name.

- `stopListening(event, callback)` removes one callback. Omit the callback to remove all listeners for the event. `stopListeningForNotification(callback)` removes one notification callback.
- Register `subscribed(callback)` before attachment to receive the initial notification. It fires on the first `murmur.attached` that includes the channel, when a live join is confirmed, and on successful attachment after a connection failure. Joining or leaving another channel preserves the existing channels' subscription state. Wait for this callback before fetching initial state.
- On a private or presence channel, `error(callback)` receives that channel's numeric authorization denial status. Other authorized and public channels remain eligible for the shared connection. Retry a denied channel through `echo.connector.murmur.reauthorize(name)` or by leaving and rejoining it.
- `leave('orders.1')` leaves public, private, and presence variants. `leaveChannel('private-orders.1')` leaves just the private one. The `private-` and `presence-` prefixes identify topics that require authorization.
- `echo.connector.murmur` exposes the underlying client for statistics, streams, and replay gaps. In TypeScript, read `echo.connector` into an `unknown` variable and narrow it with `instanceof MurmurConnector` to access the typed client.
- `echo.disconnect()` disconnects this client and closes its independent streams. When sharing across tabs, remaining tabs can keep using the group and elect a new leader if needed. Call `echo.connect()` to create a fresh connector, then rejoin the channels you need.

Echo can join, leave, and renew private and presence tokens on the open stream when live changes are available. A channel's subscribed callback waits for confirmation on the stream. See [attachment and replay](./javascript.md#attachment-and-replay).

## Presence channels

Use `echo.join('room')` or `echo.connector.presenceChannel('room')` to join `presence-room`. The connector also routes `channel('presence-room')` to the presence channel.

```js
echo.join('room')
  .here(users => console.log(users))
  .joining(user => console.log('joined', user))
  .leaving(user => console.log('left', user))
```

Callbacks receive plain-object member info directly when supplied. With no info they receive `{ id }`, and with other JSON values they receive `{ id, info }`. The `here` callback receives an array of these values. Presence failures reach the channel's `error()` callback as `{ reason }`. Leave with `echo.leave('room')` or target only this subscription with `echo.leaveChannel('presence-room')`.

## Client events

Enable [client events](./configuration.md#presence-and-client-events) on the server. Private and presence channels expose chainable `whisper`, `listenForWhisper`, and `stopListeningForWhisper`. Public channels have no `whisper` method. On a public channel, `listenForWhisper` registers nothing and warns once per connector. `stopListeningForWhisper` does nothing.

```js
const room = echo.join('room')
room.listenForWhisper('typing', data => console.log(data))
room.whisper('typing', { active: true })
room.stopListeningForWhisper('typing')
```

Send after attachment. Echo always prepends `client-`, so `whisper('client-x', data)` sends `client-client-x`. Use `listenForWhisper('x', callback)` for whispers, with only the payload passed to the callback. Murmur's `listen('.client-x')` receives only ordinary broadcasts with that name. Pusher and Reverb can deliver client events to a handler bound to that name.

## Connection status

`connectionStatus()` reports the shared connection's state. `onConnectionChange(callback)` on the connector returns an unsubscribe function.

| Status | Meaning |
| --- | --- |
| `disconnected` | No shared connection is needed, the client is closed, the page lifecycle suspended the stream, or every joined topic is unauthorized. |
| `connecting` | The client is preparing or opening the stream after a subscription change or explicit reauthorization. |
| `connected` | The shared stream is open. Attachment is reported through `subscribed(callback)`. |
| `reconnecting` | An attempt failed or the connection dropped, and the client is retrying with backoff. |
| `failed` | The subscription could not be prepared, for example because the EventSource URL exceeds the request budget or the fetch opening request received 400 or 413. Change the subscription to try again. |

## Limitations

Murmur's Echo connector has these limitations.

- Encrypted private channels throw an unsupported-channel error.
- Wildcard event listeners are unavailable. Register named events with `listen`.

`@laravel/echo-react` and `@laravel/echo-vue` 2.6.3 were checked once by hand with the built connector in jsdom using a fake EventSource; that check is not part of this repository's test suite. In both packages, mounted consumers received public events, private events, and notifications. The connection-status hook reached `connected`, and unmounting released the channels and closed the connection.
