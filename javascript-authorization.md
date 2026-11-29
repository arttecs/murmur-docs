# JavaScript authorization

Configure private-channel authorization in the Murmur JavaScript client, including CSRF handling, token refresh, retries, and custom authorizers.

Presence channels use the same authorization flow and require tokens carrying a member claim. See [Presence channels](./presence-channels.md#issue-a-member-token).

## Authorization

The client requests the subscription tokens described in [private channels](./private-channels.md). The [Laravel Echo connector](./laravel-echo.md#connector-options) adds CSRF and bearer token options to the request described here.

For each private or presence channel that needs a token, the client sends a JSON `POST` to `authEndpoint` with a body such as `{ "channel_name": "private-orders.42" }`. Once the shared connection ID is known, the body also includes `socket_id`. Up to four requests run concurrently per connection attempt. A change that replaces a pending attempt or closes the client aborts its outstanding requests. By default the client uses `credentials: 'include'`, the `Accept: application/json` and `Content-Type: application/json` headers, and the URL-decoded `XSRF-TOKEN` cookie as `X-XSRF-TOKEN` when the cookie is readable. For Laravel session authentication, make the session and CSRF cookies available and configure CORS if the endpoint is cross-origin.

`auth.headers` accepts a `Record<string, string>` or a function that returns one synchronously or asynchronously. The client calls the function for each token request and merges the headers over the defaults case-insensitively. A supplied `X-XSRF-TOKEN` takes precedence over the cookie. `auth.credentials` is a Fetch `RequestCredentials` value and defaults to `'include'`. Setting `credentials: 'omit'` skips reading the `XSRF-TOKEN` cookie. Use `withCredentials` to configure credentials on the SSE connections.

For an API that uses bearer tokens, read the current access token when authorization runs.

```js
const murmur = new Murmur({
  url: 'https://events.example.com/sse',
  authEndpoint: 'https://api.example.com/realtime/token',
  auth: {
    credentials: 'omit',
    headers: () => {
      const token = sessionStorage.getItem('access_token')
      if (!token) {
        throw new Error('Sign in to authorize private channels')
      }
      return { Authorization: `Bearer ${token}` }
    },
  },
})
```

A successful request returns `{ token, expires_at }`, with expiry in Unix seconds. The client caches credentials by channel and normally refreshes them when their remaining lifetime reaches `tokenRefreshMarginSeconds` or less. When live changes are available, the client refreshes credentials before expiry and sends the new tokens on the open stream. Leaving a topic drops its cached credentials.

The client counts SSE failures before the shared stream opens when the attempt sent credentials and the failure either reports HTTP 401 or 403 or exposes no status. Native EventSource does not expose HTTP status. An explicit origin refusal that the client can read does not count as a credential failure. A cross-origin refusal exposes no status and is counted. The client drops the credentials sent on the second, fourth, eighth, and subsequent power-of-two failures. If the first counted failure exposes 401 or 403, the client drops credentials immediately and then on the fourth, eighth, and subsequent power-of-two failures. Known failures with other statuses leave this count and the cache unchanged. An attach marker resets the schedule. The normal expiry margin still applies on every attempt.

Authorization responses with status 408, 425, or 429 retry with backoff, as do 5xx responses, network errors, and invalid token responses. A valid `Retry-After` header in whole seconds or IMF-fixdate form, such as `Sun, 06 Nov 1994 08:49:37 GMT`, sets a minimum delay for the failed attempt, capped at `maxRetryMs`. Other 4xx responses, including 401, 403, 419, and 422, leave the affected channel out of the shared connection. Call `murmur.reauthorize('orders.42')` to retry a denied channel, call `murmur.reauthorize()` to retry all denied channels, or leave and rejoin the channel.

To control how tokens are requested, pass an `authorizer(channels, signal)` function. Whenever an eligible private or presence topic needs credentials, the function receives all eligible private and presence wire topic names, including those with cached credentials. A rejection with a numeric 4xx `status`, except for 408, 425, and 429, denies only the topics without valid cached credentials. The client can keep unexpired batch credentials on a rejection even if it was attempting to refresh them. Other rejections retry with backoff. Reject with the HTTP `Response` to pass its `Retry-After` header through to the retry logic. The custom authorizer takes over requests from `authEndpoint`, `auth`, and the client's `fetch` option.

Resolve with one token result or an array of results. Use `{ token, expires_at, channels }` to declare the full wire topic names covered by each token. When `channels` is omitted, the client treats the token as covering the whole batch. Multiple tokens are cached as a group only when every token in the result omits `channels`. The result must cover every requested topic the application still grants. A successful result denies each uncovered topic with a 403, discards its cached credentials, and leaves it out of the SSE request. An empty result array denies the entire batch.

```js
const murmur = new Murmur({
  url: 'https://events.example.com/sse',
  authorizer: async (channels, signal) => {
    const response = await fetch('/api/realtime/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topics: channels }),
      signal,
    })
    if (!response.ok) {
      throw response
    }
    return response.json()
  },
})
```

The fetch transport sends tokens in the JSON body. With live changes, the client renews tokens on the open stream with either transport. The server defaults to 50 topics per connection and limits subscription bodies to 32,768 bytes. The following URL limits apply to EventSource. The server has an 8 KiB limit for the request line and headers. The client limits the UTF-8 byte length of the path and query to 6 KiB to reserve room for headers. It checks the largest possible reconnect URL, reserving a 32-character `connection` ID, a `lastEventId` with two 18-digit components, and a `fresh` list containing every topic.

| Example wire topic | Guaranteed client capacity | Largest reconnect URL path and query |
| --- | ---: | ---: |
| `private-orders.0042` | 30 | 5,991 bytes |
| `private-orders.00000000-0000-4000-8000-000000000042` | 19 | 5,868 bytes |
| `private-a` | 37 | 6,142 bytes |

These measurements use `/sse`, distinct topics of each example's length, the client's URL encoding, the full reconnect reservation, and one default-shaped HS256 JWT per topic with a 10-digit Unix expiry. The guaranteed capacity is lower than what a single request can carry. Extra query parameters or longer tokens take up part of the same budget. If a subscription exceeds that budget, the client emits `error` and waits for a subscription change. For pages with many private channels, configure a custom `authorizer` that returns one [multi-topic token](./private-channels.md#topic-names-and-request-limits). The server-side measurements are in the [request head budget](./wire-protocol.md#request-head-budget).
