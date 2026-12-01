# Wire protocol

Implement a Murmur client or transport using protocol 1, including SSE frame formats, replay cursors, private-topic tokens, and HTTP publishing.

Murmur serves HTTP and [Server-Sent Events (SSE)](./server-sent-events.md). Most applications use the [JavaScript client](./javascript.md) or the [Laravel Echo connector](./laravel-echo.md), which implement this protocol. The SSE server and Laravel application expose the routes below. The Laravel authorization endpoint can have a different base URL. The SSE server includes `X-Murmur-Protocol: 1` in the responses it generates for `GET /sse`, `POST /sse`, `POST /sse/subscriptions`, `GET /health`, and `GET /ready`, including route-level errors. The PHP constant is `Server::PROTOCOL`. CORS-enabled subscription responses expose `Retry-After` and `X-Murmur-Protocol`. The request line and headers of any request must fit in 8 KiB, which bounds the combined length of the subscription query parameters; a larger request is answered with 431.

| Method and path | Purpose |
| --- | --- |
| `GET /sse` | Subscribe to topics, optionally replaying retained events. |
| `POST /sse` | Subscribe using a JSON request body. |
| `POST /sse/subscriptions` | Replace the desired topics or renew tokens on an open stream. |
| `OPTIONS /sse`, `OPTIONS /sse/subscriptions` | Check cross-origin access before a browser request. |
| `POST /publish` | Publish to a server with HTTP publishing enabled and an in-memory event log. |
| `GET /health` | Check that the HTTP server is alive. |
| `GET /ready` | Check that the server is ready to deliver live events. |
| `POST /sse/whisper` | Send a client event from an attached stream when enabled. |
| `POST /broadcasting/auth` | Exchange access to one private or presence channel for a subscription token through Laravel. |

Unrecognized method and path combinations on the SSE server return 404. It serves one request per TCP connection. The default cap is 1000 accepted sockets, including open SSE streams. Additional sockets are closed without a response. Accepted sockets have 10 seconds by default to complete a request before the server closes them. This deadline does not limit the lifetime of a successful SSE response. Invalid or oversized HTTP headers can be rejected by the HTTP parser before a Murmur route runs.

## Subscribe

Open a GET request to `/sse` with these URL query parameters.

| Parameter | Required | Value |
| --- | --- | --- |
| `topics` | Yes | A comma-separated list of topic names, URL-encoded as a single query parameter. |
| `token` | Depends on the authorizer | A comma-separated list of tokens that together grant access to the requested private or presence topics. The default verifier requires tokens for private and presence topics. |
| `fresh` | No | A comma-separated subset of `topics` that starts strictly after the sampled log tail. |
| `connection` | No | A previously announced connection ID to reuse across reconnects. |
| `lastEventId` | No | A fallback replay cursor when `Last-Event-ID` is absent or malformed. |

A topic is 1–200 bytes of valid UTF-8 and cannot contain a comma or any byte in `\x00–\x20` or `\x7F` (ASCII whitespace, C0 controls, and DEL). Unicode whitespace and format characters outside ASCII are allowed. Topic names are case-sensitive. A request may contain at most `server.max_topics_per_connection` entries, 50 by default. Commas delimit entries after URL decoding, and empty entries are invalid.

To keep tokens and topic lists out of the URL, send `POST /sse` with `Content-Type: application/json` and a JSON object.

```json
{"topics":["news","private-orders.42"],"tokens":["<JWT>"],"fresh":["private-orders.42"],"connection":"0123456789abcdef0123456789abcdef","lastEventId":"1710000000000-2"}
```

Only `topics` is required. It must be a nonempty array. The optional `tokens` and `fresh` fields are arrays and default to empty. Tokens must be nonempty strings. The same topic and token count limits apply as for GET, and `fresh` must contain only requested topics. The optional `connection` and `lastEventId` fields must be strings. A valid `Last-Event-ID` header takes precedence over the body cursor. The server parses the raw body as JSON and limits it to `server.max_subscription_bytes` (32,768 bytes by default).

| Status | Meaning |
| --- | --- |
| 200 | The server accepted the request and opened an SSE response. `murmur.attached` confirms that the initial tail sample and any replay have finished. |
| 400 | The topic list is missing, malformed, or over its entry limit, the connection ID is malformed, the token list is invalid, or `fresh` contains an invalid or unsubscribed topic. |
| 401 | The authorizer rejected a credential, for example because a required token is missing or a supplied token is malformed, expired, or has an invalid signature. |
| 403 | The `Origin` header is disallowed (`origin_not_allowed`), or the granted topics fail to cover at least one requested private or presence topic. |
| 413 | The POST subscription body exceeds the configured byte limit. |
| 431 | The request line and headers exceed the 8 KiB request-head limit. |
| 500 | The server could not complete the subscription, for example because the authorizer failed unexpectedly. |
| 503 | The server has reached its SSE connection limit (900 by default) or is shutting down. |

If authorization has not settled by the request deadline, the server closes the socket without a response. A successful response includes `Content-Type: text/event-stream`, `Cache-Control: no-cache`, and `X-Accel-Buffering: no`.

### Frames

Each frame uses LF line endings and ends in a blank line. A published event has one `data:` field containing a JSON object with the wire `topic` and the original JSON value in `data`. An omitted publish payload becomes JSON `null`. The event name is 1–200 bytes without CR or LF. The built-in logs assign every stored event an ID.

```text
id: 1710000000000-2
event: updated
data: {"topic":"news","data":{"title":"New release"}}

```

The server first sends `retry: 3000\n\n`, using `server.retry_ms` in milliseconds. This is an SSE reconnection hint. Immediately afterward, every connection receives an announcement before any replay or live delivery.

```text
event: murmur.connected
data: {"connection_id":"0123456789abcdef0123456789abcdef","protocol":1,"capabilities":["post","tab-exclusion"],"heartbeat":20,"control":"<control credential>"}

```

The `post` capability announces support for opening an SSE stream with POST. The `heartbeat` field gives the configured interval in seconds. When live changes are enabled, `control` is a bearer credential for changing this stream and sending whispers when enabled. The announcement has no `id:` field and does not advance the replay cursor. A connection ID is exactly 32 lowercase hexadecimal characters. When the client omits `connection`, the server generates the ID from 128 random bits and announces it only to that client. A supplied well-formed ID is used as is and several streams may share an ID. Clients should reuse only server-issued IDs. Send the ID as `connection` in the query or JSON body when reconnecting. Use a [socket ID](#sender-exclusion) as `X-Socket-ID` on Laravel requests that can trigger a `toOthers()` broadcast.

The server accepts any well-formed connection ID without authenticating it. [Exclude the sender](./broadcasting.md#exclude-the-sender) describes what a caller can do with another connection's ID, and the [proxy logging guidance](./reverse-proxies.md#logging-and-client-ips) keeps IDs out of logs.

The Laravel lifecycle events describe hub membership. On a reconnect with the same ID the new stream can join the hub before the server detects that the old stream has closed. See [lifecycle events](./lifecycle.md) for how to handle overlapping streams and missing notifications.

The attach marker and numbered heartbeats reveal the newest sampled or dispatched identifier across all topics to every subscriber. This exposes the timing and rough volume of publishing even on topics the subscriber cannot read.

The server sends each connection a heartbeat every 20 seconds by default. It spreads the writes across the interval, so connections do not all receive theirs at the same moment. A connection receives its first heartbeat between half an interval and a full interval after it attaches. For a live subscription, it can carry the ID of the newest event the server has dispatched across all topics.

```text
id: 1710000000000-2
event: murmur.heartbeat
data: {}

```

Treat `murmur.heartbeat` as a control frame. A numbered heartbeat unconditionally replaces the stored replay cursor, like a numbered `murmur.attached`. Process it before ID de-duplication and keep it out of application event callbacks. An idle subscription can receive the same heartbeat ID more than once. The server uses the latest dispatched ID even when the Redis reader is behind the stream tail. A numbered heartbeat is always at or after the newest numbered frame written on that connection. Periodic heartbeats omit `id:` while the stream is held before attachment, while there is no dispatched ID, or when the stream's cursor is ahead of the latest dispatched ID. The unnumbered event is `murmur.heartbeat` with `data: {}`. It leaves the cursor at the last ID written on the stream. A held stream queues these frames until release. Heartbeat bytes count toward `murmur_bytes_sent_total`. The heartbeat itself adds nothing to `murmur_events_sent_total`.

IDs use `<milliseconds>-<sequence>`. A received cursor must contain 1–18 decimal digits per component. Compare the two components numerically, milliseconds first. IDs increase strictly within one event log across all topics. Redis nodes serving the same stream share its IDs and order. In-memory logs have their own order and lose their history on restart.

### Replay

For a reconnect, send the latest ID received as the `Last-Event-ID` HTTP header or `lastEventId` in the query (GET) or JSON body (POST). When both are valid, the header wins. Invalid cursors are ignored.

Without a valid cursor, the server registers the subscription for live delivery before sending `murmur.connected`. It can send events dispatched during the tail sample before `murmur.attached`. On topics that are not in `fresh`, a matching event published after the client has received `murmur.connected` is delivered exactly once, before or after `murmur.attached`, while the subscription stays active and subject to sender exclusion and any signalled loss of live history. This applies to the in-memory log, to replicated workers, and to Redis.

On Redis, a stream that requests both fresh and other topics is held until the server's reader reaches the sampled tail, so events on the other topics arrive before the marker. If that wait reaches the query deadline, the stream still attaches at the sampled tail. On that stream only, an event at or below the sampled tail that the reader dispatches after the marker can be dropped. Resuming from the marker's ID never replays events that `fresh` suppressed.

Wait for `murmur.attached` before fetching initial state or invoking subscribed callbacks.

Replay sends retained matching events with IDs strictly greater than the cursor and at or before the sampled tail, in log order. When `fresh` is present, every entry must also appear in `topics`. Fresh topics deliver only events strictly after the sampled tail. With a cursor, the other topics replay from it. Every connection samples the tail, including one without a cursor or with only fresh topics. Redis uses one tail read within the existing query deadline, with no history lookup when there are no topics to replay. A failed tail sample closes the stream through the same path as a failed replay. The initial `murmur.connected` may arrive while the sample is pending. When replay fails before the attach marker, lifecycle delivery can still report `ConnectionOpened` followed by `ConnectionClosed` with reason `error`.

The stream starts with `retry:`, then `murmur.connected`. Before the single attach marker, a subscription with a cursor can receive an initial `murmur.gap` and replayed events. A subscription without a cursor receives held numbered events at or before the sampled tail on its non-fresh topics before the marker, in log order. Remaining held frames and live delivery follow the marker.

```text
id: 1710000000000-2
event: murmur.attached
data: {}

```

The marker's ID is the sampled tail or the highest ID already written on this connection, whichever is greater. On Redis, a stream without a cursor and without fresh topics uses the reader's position in place of a sampled tail that is ahead of it, so entries the reader has yet to dispatch arrive after the marker. This also applies after a gap and when the requested cursor was ahead of the tail. Treat it as a control frame and process it before applying any ID de-duplication. A numbered marker resets the client's newest ID even if it equals the last replayed ID or is lower than the cursor sent on the request. The server withholds subsequent numbered events at or before the marker's ID, including entries arriving late from the Redis reader. The marker's bytes count toward `murmur_bytes_sent_total`, and the event and replay counters count event frames, including numbered presence transitions.

The marker omits `id:` when the server has neither position, for example on an empty log. An unnumbered marker acknowledges attachment without changing the client's cursor. A client that connects without a cursor on an empty log has no resume point until it receives a numbered frame.

Include a newly added topic in `fresh` on the attempt that adds it. Once `murmur.attached` arrives on that connection, omit that topic from `fresh` on reconnect and send the latest cursor, if available. When a cursor is available, ordinary replay then starts at the acknowledged join or later. If the stream drops before the marker arrives, send `fresh` again for the unacknowledged topic. Numbered events received before the marker do not acknowledge the join. The server evaluates `fresh` per request, so clients that use it must build a new URL per attempt instead of letting native `EventSource` retry the same URL.

Live events arriving during replay are held for release around the attach marker. The server drops duplicate or older event IDs once it has written a frame with the same or a newer ID. The connection closes before the attach marker if the tail sample or replay query fails, replay cannot be encoded, or the held live data exceeds `server.max_buffer_bytes`. If the stream ends before the marker, a client that rebuilds its subscription request should wait for the `retry:` delay it received or use its own backoff. The server also closes a stream when the output queued for it, beyond what the kernel has accepted for the socket, exceeds the byte limit. The default byte limit is 1,048,576.

The server can send an unnumbered gap frame before resuming delivery.

```text
event: murmur.gap
data: {}

```

- With an in-memory log, a cursor older than log creation or the last evicted event signals a gap. With Redis, a cursor older than the first retained entry signals a gap if Redis reports trimmed history. An unparseable first retained Redis ID also signals a gap.
- A supplied cursor newer than the sampled tail is not treated as lost history, because a cursor can legitimately lie ahead of the log: Laravel's stream URLs carry a time-based cursor, and event IDs are time-based. The server sends no `murmur.gap` for it; a numbered marker corrects the cursor to the tail. After a restart, while the in-memory log is empty, a request that asks to replay from a cursor below the new log's floor receives `murmur.gap` followed by an unnumbered attach marker, and reconnecting with that same cursor repeats the gap until a numbered marker or heartbeat supplies a replacement, which can come from an event on any topic. Two cases are not detected: a cursor issued by a Redis stream that was later deleted or recreated, and a cursor that is ahead of the log because clocks differ. A cursor kept from before an in-memory server restarted is detected, because it falls below the new log's floor.
- A trim gap may be followed by matching retained events. A tail-only sample does not check for trimmed history. A gap indicates that the log cannot guarantee complete history. The log may report a trim gap even if the trimmed entries belonged only to fresh topics. Clients that need a complete view should refresh it from the application.
- If replay would exceed `server.max_replay_events` events eligible for delivery (1000 by default) or the encoded replay frames for this recipient would exceed half of `server.max_buffer_bytes`, the server sends the gap and discards the replay batch. It sends the attach marker before continuing with held and live events.
- If the Redis reader discovers history was trimmed past its cursor, the server sends a gap to live subscribers before delivering retained events or advancing heartbeats past the loss. The reader reads at most 1,000 entries at a time and checks on recovery and before dispatching a batch that reaches the configured log size or 1,000 entries, whichever is smaller. This covers a reader that falls behind while still connected, **provided every publisher trims the stream with the same `log_size` this server is configured with**. Losses are not detected when a publisher trims to a smaller size, when the stream is trimmed by other means (`XTRIM`, `MINID`, `XDEL`), or when the key is deleted or recreated. A failed check causes the reader to retry from its previous cursor.

The `murmur.` event namespace is reserved. `murmur.end` is published by Laravel's `Stream::close()` with a regular event ID and an envelope containing the stream topic and `"data":null`. A stream client can stop consuming that stream upon receiving the marker. The SSE server delivers the marker as an event and leaves the HTTP connection open. The Laravel broadcast and direct publish APIs reject application event names starting with `murmur.`. `POST /publish` answers 422 for reserved names, and Laravel’s Redis publisher rejects them. Both publishing paths allow `murmur.end`. The server’s Redis reader skips reserved names during live delivery and replay, with exceptions for `murmur.end` and for `murmur.presence.joined` and `murmur.presence.left` on presence topics.

### Private and presence topics

Topic names beginning with `private-` or `presence-` require authorization. Presence topics require a member claim in a covering token, even with member tracking disabled. The default authorizer accepts an HS256 JWT signed with the same shared secret as the server, at least 32 bytes long. Each token has these claims.

| Claim | Value |
| --- | --- |
| `topics` | JSON array of valid full wire topic names, including the `private-` or `presence-` prefix where applicable. Each protected topic must match an entry exactly. |
| `exp` | Positive integer Unix expiration time in seconds. Laravel issues tokens for `token_ttl` seconds, 900 by default. |
| `member` | Object with string `id` and optional JSON `info`. Required to authorize a presence topic. |

The server verifies the JWT signature and expiration with no clock leeway. It validates `topics` and `exp`, and validates `member` whenever it is present. An invalid member claim invalidates the entire token and returns 401 on initial subscription. Laravel includes `member` when it issues a presence token. If another issuer adds `nbf` or `iat`, the server also rejects a token whose `nbf`, or whose `iat` when `nbf` is absent, is later than its own clock, again with no leeway; omit both claims or keep the clocks synchronized. With the default authorizer, a public-only request can omit `token`. When supplied, the comma-separated list must contain only nonempty items and at most `server.max_topics_per_connection` tokens. The server verifies every distinct token, including those unused by the subscription. One expired token fails the entire request with 401, even if the other tokens cover all the topics. Drop a channel's token when you leave that channel and refresh before the earliest expiry of any token you still send.

The server checks the union of the grants against the requested protected topics. When grants overlap, each protected topic stays authorized through the latest expiry of a token that covers it. The server closes the stream at the first of those per-topic expiries. Public topics do not impose an expiry. If the calculated expiry is more than ten years away or exceeds the platform's timer range, the server keeps the stream open without scheduling an expiry.

A deployment may replace token verification. In that case the token format and handling of an omitted token are deployment-defined. Tokens still cannot contain commas when sent in a GET query, where they delimit list entries after URL decoding. The initial subscription status codes and grant coverage and expiry rules are the same.

### Laravel authorization

See [private channels](./private-channels.md) for the application setup.

Use `POST /broadcasting/auth` on the Laravel application. The application registers the route through Laravel's broadcasting setup. Send an authenticated JSON request with `Content-Type: application/json` and a body such as `{"channel_name":"private-orders.42"}`. The optional `socket_id` is accepted and ignored. The token grants access to a topic and the connection ID grants no access. Include the credentials required by the application's route middleware.

Laravel strips the `private-` or `presence-` prefix and checks the registered channel callback with its configured guards. An authorized request receives 200 with `{"token":"<JWT>","expires_at":1710000900}`. The token covers exactly the requested topic and `expires_at` is the Unix time in seconds from the token. Missing or invalid channel names, public channels, unauthenticated requests, and denied channel callbacks receive 403. Application middleware may reject the request earlier.

For several private topics, make one authorization request per topic and send the resulting tokens together in the POST body or the GET query. An application can also authorize several topics in its own endpoint and return one token minted with `Murmur::token(['private-orders.42', 'private-orders.43'])`.

Presence authorization includes a `member` claim with a string `id` and optional JSON `info`. See [Presence channels](./presence-channels.md) for the callback and identity rules.

### Request head budget

For GET subscriptions, the topic and token lists each have a default cap of 50 entries, and the 8 KiB limit applies to the entire request line and headers. The byte limit often takes effect before the count limit when sending one JWT per channel. These measurements use one default HS256 token per channel, URL-encoded lists, a 32-character `connection` and an 18-character `lastEventId` in the URL, with no `fresh` parameter or `Last-Event-ID` header. Each count is the most channels the server accepted over HTTP/1.1 for that setup with the default count limit.

| Example wire topic | Topic bytes | JWT bytes | Lean headers | Chrome-style headers | Lean headers with a 1 KiB cookie value |
| --- | ---: | ---: | ---: | ---: | ---: |
| `private-a` | 9 | 136 | 50 | 49 | 46 |
| `private-orders.0042` | 19 | 149 | 45 | 43 | 40 |
| `private-orders.00000000-0000-4000-8000-000000000042` | 51 | 192 | 32 | 30 | 27 |
| 200-byte ASCII topic | 200 | 391 | 13 | 12 | 11 |

Lean requests used `Host: events.example.test`, `Accept: text/event-stream` and `Origin: https://app.example.test`. The Chrome-style requests modeled a cross-origin, same-site EventSource on macOS. They added `Connection`, `Cache-Control`, `User-Agent`, `Sec-CH-UA`, `Sec-CH-UA-Mobile`, `Sec-CH-UA-Platform`, `Sec-Fetch-Site`, `Sec-Fetch-Mode`, `Sec-Fetch-Dest`, `Referer`, `Accept-Encoding` and `Accept-Language`, for 580 bytes of header lines in total, with CRLF endings and no cookie.

Allow room for the browser's actual headers and for longer encoded topic names. A single multi-topic token reduces the request size by sharing the JWT header, signature, and expiry across the authorized topics.

### CORS

The default `server.allowed_origins` list is empty. The subscription handler serves requests without an `Origin` header and omits `Access-Control-Allow-Origin`. A request with an `Origin` header receives 403 unless its origin matches the origin of `MURMUR_PUBLIC_URL` or an entry in the allowlist. Configure complete origins (`scheme://host[:port]`) without paths, trailing slashes, queries, or fragments. Write internationalised hosts in punycode. Matching is case-insensitive for the scheme and host, compares ports numerically, and accepts equivalent spellings of bracketed IPv6 literals. Explicit HTTP port 80 and HTTPS port 443 are equivalent to an omitted port. The handler echoes an allowed request's `Origin` value. A list containing `*` allows every origin and returns `Access-Control-Allow-Origin: *`. The SSE server adds `Vary: Origin` to routed responses whenever the list excludes `*`.

Allowed preflights return 204 with `Access-Control-Allow-Methods: GET, POST`, `Access-Control-Allow-Headers: Authorization, Content-Type, Last-Event-ID`, and `Access-Control-Max-Age: 600`. A refused origin receives 403 with `{"error":"origin_not_allowed"}`. Murmur does not emit `Access-Control-Allow-Credentials`. For credentialed cross-origin requests or extra request headers, [configure CORS at the proxy](./reverse-proxies.md#credentialed-cors-and-extra-headers). Otherwise, leave CORS headers and preflight to Murmur to avoid duplicate `Access-Control-Allow-Origin` values. CORS on the Laravel authorization route is controlled by the Laravel application.

## Change subscriptions

After `murmur.attached`, send `POST /sse/subscriptions` with `Authorization: Bearer <control credential>` and a JSON body.

```json
{"rev":1,"topics":["news","private-orders.42"],"tokens":["<JWT>"]}
```

Send the entire desired topic set on every change. Omitting a topic leaves it, and sending the same topics with new tokens renews the grants. The topic array must be nonempty. Close the stream to leave every topic. The optional `tokens` array defaults to empty. Still-valid grants held on the stream can cover requested private or presence topics. Use an integer revision from 1 through 9,007,199,254,740,991, increasing it after each applied change. The same topic, token and body limits apply as for `POST /sse`.

A successful response contains the applied revision, accepted topics, denied topics, the authorization expiry as Unix seconds or `null`, and the server's current dispatch position as an event ID or `null`.

```json
{"rev":1,"topics":["news"],"denied":["private-orders.42"],"expires_at":null,"position":"1710000000000-2"}
```

New topics start with live delivery. When there is a dispatch position, the server sends a numbered heartbeat at that position or an SSE comment if the stream already wrote a newer ID. Confirm a join only after a successful reply and after the stream cursor reaches or passes that reply's `position`. A null position needs no cursor check. If the connection drops before confirmation, treat the join as fresh on reconnect.

| Status | Meaning |
| --- | --- |
| 200 | The change applied. Check `denied` for private or presence topics without coverage. |
| 400 | Malformed JSON, invalid revision, or invalid topic or token fields. |
| 401 | Missing or invalid control credential. Includes `WWW-Authenticate: Bearer`. |
| 403 | Disallowed origin, with `origin_not_allowed`. |
| 404 | The endpoint is disabled, or the stream could not be found or reached, with `connection_not_found` in the latter case. |
| 409 | `not_attached` if initial attachment has not finished, or `stale_revision` with the current `rev` and `topics` if the revision is no longer newer. |
| 413 | The request body exceeds the configured byte limit. |
| 422 | `invalid_token` if authorization rejected a token, a supplied grant has expired, or no requested topic can be accepted. |
| 429 | The change rate limit was reached. `Retry-After` gives the delay in seconds. |
| 431 | The request line and headers exceed the request-head limit. |
| 500 | The authorizer failed unexpectedly. |
| 503 | The server cannot accept the change, for example during shutdown. |

## Presence frames

The `presence` capability in `murmur.connected` announces member tracking. Without it, a valid member token still grants access to ordinary events on the topic.

```text
event: murmur.presence.members
data: {"topic":"presence-room","members":[{"id":"42","info":{"name":"Ada"}}],"position":"1710000000000-1","part":0}

id: 1710000000000-2
event: murmur.presence.joined
data: {"topic":"presence-room","data":{"id":"43"}}

id: 1710000000000-3
event: murmur.presence.left
data: {"topic":"presence-room","data":{"id":"43"}}

event: murmur.presence.failed
data: {"topic":"presence-room","reason":"unavailable"}
```

A snapshot has no SSE ID. Parts start at zero and share a `position`. Each intermediate part has `more: true`. The final part omits `more`. Each frame fits the smaller of 65,536 bytes and one eighth of the connection buffer. A new `part: 0` discards an incomplete series. A snapshot queue that makes no progress for 60 seconds closes the stream as `slow_consumer`.

Numbered transitions can arrive before the first snapshot. A join adds or replaces by ID, including the subscriber's own join. A leave carries only the ID and removes it if present. Retain the last 1,024 distinct transitions per topic across reconnects of the same client, deduplicated by event ID. On the final part, replace the list and reapply retained transitions above `position` in numeric milliseconds and sequence order. Ignore subsequent transitions at or below that position. A null position denotes an empty log. Apply that snapshot as received and clear the retained tail.

The server bounds intervening transitions for the topic between issuing the join and writing the final part to 512. If the series would exceed that bound, the server abandons it and retries from `part: 0` after backoff. Initial joins follow replay, including after a replay gap. Snapshots can also arrive unsolicited after a live log gap or node recovery, or before the response to a live subscription change.

The unnumbered failure frame preserves the current list. The server suppresses repeated reasons until the state changes. For `full`, remove the topic and add it again to retry. For `unavailable`, the server retries with backoff and sends a snapshot on success.

Renewing with a different member ID removes the topic and returns 200 with that topic in `denied`. If no topics remain, the result has `topics: []` and the server ends the stream as expired. If the same connection adds the topic again with a different member during leave grace, the old member's entry leaves immediately before the new join.

## Send a whisper

A stream with the `whisper` capability can send `POST /sse/whisper` using its control credential. The request uses the same origin policy and preflight as live changes.

```http
POST /sse/whisper HTTP/1.1
Authorization: Bearer <control credential>
Content-Type: application/json

{"topic":"presence-room","event":"client-typing","data":{"active":true}}
```

Use an event name of at most 200 bytes without CR or LF and with a nonempty suffix after `client-`. Include `data`, which may be any JSON value. The owner checks that the stream is attached, subscribed to the private or presence topic, and covered by an unexpired grant.

| Status | Meaning |
| --- | --- |
| 202 | Accepted. Delivery is best effort, including when Redis publish fails after acceptance. |
| 400 | Invalid or unreadable request body. |
| 401 | Invalid or missing control credential. Includes `WWW-Authenticate: Bearer`. |
| 403 | `origin_not_allowed` or `forbidden_topic`. |
| 404 | Endpoint disabled, or `connection_not_found` when the stream or its owner cannot be reached. |
| 409 | `not_attached`. |
| 413 | Body or forwarded request too large. |
| 429 | Rate or forwarding capacity exceeded. Includes `Retry-After` in seconds. |
| 503 | Server draining or whisper transport known unavailable. |

Responses with an error code use JSON such as `{"error":"forbidden_topic"}`. Other responses in the table have empty bodies. A route failure can return 500. Browser preflight returns 204 when allowed, 403 with `origin_not_allowed` when refused, or 404 when disabled.

```text
event: client-typing
data: {"topic":"presence-room","data":{"active":true},"whisper":true,"member":"42"}
```

The server sets the top-level `whisper` marker and supplies the signed member ID on presence topics. It skips the sending stream. Other eligible streams, including other tabs, can receive the frame. Whispers have no SSE ID and never enter the event log or replay. See [Redis client events](./redis.md#client-events) for forwarding and fan-out.

## Publish

Send `POST /publish` to the SSE server for the HTTP driver. Use a JSON object with a valid `topic` string, a valid `event` name string, and optionally a `data` value of any JSON type. Send `Content-Type: application/json` for JSON. The handler validates the raw body as JSON regardless of its content type. Both request forms accept an optional `except` string containing a [socket ID](#sender-exclusion).

```json
{"topic":"news","event":"updated","data":{"title":"New release"}}
```

To publish one event to several topics in one request, send `topics` in place of `topic`. It must be a non-empty array of distinct valid topic strings with at most `server.max_topics_per_publish` entries, 100 by default. Sending both fields is invalid. The server validates the signature, the payload, and every topic before it appends anything, then appends one event per topic in the order given, each with its own ID.

```json
{"topics":["private-orders.42","private-users.7"],"event":"shipped","data":{"order":42}}
```

Set `X-Murmur-Timestamp` to the current Unix time in seconds as decimal digits. Set `X-Murmur-Signature` to the lowercase hexadecimal HMAC-SHA256 of the exact bytes below, using the shared secret as the key.

```text
<timestamp>.<raw request body>
```

Use the timestamp's canonical decimal form. The server normalizes it to an integer before signature verification. The dot is a literal ASCII period. Include all body bytes, including any whitespace or final newline, exactly as sent. The absolute difference between the timestamp and the server clock must be at most `server.signature_tolerance` seconds, 60 by default. A signature can be replayed in that window, so restrict publishing to a trusted network.

The raw body may be at most `server.max_payload_bytes` bytes, 65536 by default, including the JSON object and all its syntax. The limit applies to fixed-length and chunked requests.

| Status | Meaning |
| --- | --- |
| 202 | Accepted. The JSON response is `{"id":"<assigned ID>"}` for `topic`, or `{"ids":["<assigned ID>", …]}` in topic order for `topics`. |
| 401 | Missing or invalid signing headers, timestamp outside the tolerance, or incorrect signature. |
| 413 | Body above the byte limit. |
| 422 | A malformed body, including invalid JSON, topic, topic list, event name, or exclusion socket ID, or a reserved `murmur.` event name other than `murmur.end`. Nothing is appended. |
| 404 | HTTP publishing is unavailable on this server, including with the Redis driver. |
| 503 | Only with [several workers](./production.md#several-workers-on-one-port). The publish was not appended. Retrying is safe. |
| 504 | Only with several workers. The worker stopped waiting for the supervisor's answer. The publish may have been appended, so a retry can duplicate it. |

A 422 for an invalid payload carries `X-Murmur-Publish-Topics` with the server's topic limit. A server from before `topics` existed answers 422 without that header, which is how a publisher tells the two apart.

With several workers, a publisher can send `X-Murmur-Publish-Timeout` with its total request deadline in milliseconds, as an integer from 100 to 5000. The worker then answers 503 or 504 before the publisher gives up, which keeps the outcome known whenever possible. The server ignores other values and uses its own deadline. The Laravel HTTP publisher sends the header when `http.timeout` is at most 5 seconds.

A route failure can return 500. Publish error responses have empty bodies at the Murmur route level. The HTTP parser and intermediaries may produce their own responses.

### Sender exclusion

The `tab-exclusion` capability in `murmur.connected` announces support for socket IDs of the form `<connection id>.<tab>`. The connection ID is 32 lowercase hexadecimal characters and the tab suffix is 16 lowercase hexadecimal characters. The `connection` subscription parameter still takes the bare connection ID.

A plain ID in `except` skips every subscribed stream with that ID. A suffixed ID delivers to matching subscribed streams with a top-level `except_tab` field. Other subscribed streams receive the usual envelope. These rules apply to live delivery and replay, including when the HTTP driver replicates publications across workers.

For example, publish this body to exclude one tab.

```json
{"topic":"news","event":"updated","data":{"title":"New release"},"except":"0123456789abcdef0123456789abcdef.0011223344556677"}
```

A matching stream receives a frame like this.

```text
id: 1735689600000-0
event: updated
data: {"topic":"news","data":{"title":"New release"},"except_tab":"0011223344556677"}
```

Only the server sets the top-level marker. A payload field of the same name stays inside `data`. A client that [shares the stream across tabs](./javascript.md#share-one-connection-between-tabs) uses the marker to skip the named tab.

### Publish through Redis

See [Redis driver](./redis.md) for configuration.

For the Redis driver, write to the same stream key and Redis database as the readers. The stream key is Laravel's configured Redis key prefix followed by `murmur.redis.stream` (default suffix `murmur:events`). The publisher runs this Redis command with each field value as a separate argument.

```text
XADD <stream-key> MAXLEN ~ <log-size> * topic <topic> name <event-name> data <json-value> [except <connection-id> [except_tab <tab>]]
```

To publish one event to several topics, the Laravel publisher runs one Lua script with `EVAL` that issues this command once per topic, so the entries are written together and in order. Redis cannot roll back a script, so an error raised by a later entry leaves the earlier entries in the stream.

The default target length is 10000 entries, shared across topics. Redis assigns the ID. Use the same topic and event name rules as HTTP. The `data` field is the JSON encoding of the payload alone and is limited to `server.max_payload_bytes` bytes. Readers skip entries with missing or invalid fields, unparseable IDs, oversized data, or data that cannot be decoded and encoded again as JSON. Store the bare connection ID in `except` and, for tab exclusion, store the suffix in `except_tab`. A tab suffix requires a valid `except` field. Redis publishing uses Redis access controls.

## Probes and graceful shutdown

`GET /health` returns HTTP 200 with `{"status":"ok","connections":0}`, where `connections` is the number of attached SSE subscriptions. Use it for liveness.

`GET /ready` returns HTTP 200 with `{"status":"ready"}` when the server is listening, shutdown has not started, and its event log can deliver live events. It returns HTTP 503 with `{"status":"unavailable"}` while the live log is unavailable or shutdown is in progress. Both responses have `Cache-Control: no-store`. A Redis-backed server first binds its listener after establishing the starting cursor and remains live during later Redis outages.

On graceful shutdown the listener closes immediately. Requests reaching `/ready` or `/sse` on already accepted sockets during shutdown receive 503. Existing streams end at evenly spaced intervals across `server.shutdown_spread` seconds (2 by default). A lone stream ends immediately. Setting the spread to zero ends all streams together. Streams continue to receive live events until they end. Before a scheduled stream ends, the server sends another SSE `retry:` hint chosen uniformly from the configured interval through twice that interval, in milliseconds within PHP's integer range. Clients reconnect using their latest cursor. The server closes any sockets still open at the `server.shutdown_grace` deadline, 5 seconds by default.
