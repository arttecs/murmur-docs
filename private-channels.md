# Private channels and authorization

Authorize private SSE channels with Laravel broadcasting guards, issue subscription tokens, and combine authorized topics in a single request.

## Register routes and channel callbacks

Register Laravel's broadcasting routes with `php artisan install:broadcasting`, `withBroadcasting()`, or `Broadcast::routes()`. Define private channel callbacks with `Broadcast::channel()` using patterns such as `orders.{orderId}`. Laravel's route issues Murmur tokens when `murmur` is the default [broadcast connection](./broadcasting.md#configure-the-broadcast-connection). With another default, add a [second authorization route](./reverb.md#authorize-private-channels-on-the-second-connection).

Send an authenticated JSON request to `POST /broadcasting/auth` with `{"channel_name":"private-orders.42"}`. The app's middleware controls credentials. Laravel uses the channel's configured guard and returns `{"token":"<JWT>","expires_at":1710000900}` for an authorized channel or 403 for a denied, missing, invalid, or public channel. Each token covers one channel. An optional `socket_id` is ignored because the token authorizes the channel and the connection ID grants no access.

For presence authorization and member tokens, see [Presence channels](./presence-channels.md).

## Subscribe with tokens

Request a token for each private topic. With `POST /sse`, send the tokens in the JSON `tokens` array. With `GET /sse`, send a comma-separated, URL-encoded `token` query parameter. One expired token anywhere in the list fails the initial request with 401, even when other tokens grant all requested topics. The JavaScript client can renew tokens on the open stream when the server supports [live subscription changes](./wire-protocol.md#change-subscriptions).

## Topic names and request limits

Topic names must be valid UTF-8, occupy 1–200 bytes, and contain no commas or bytes in the ranges `\x00–\x20` and `\x7F` (ASCII whitespace, C0 controls, and DEL). For GET subscriptions, the 8 KiB request-head limit often takes effect before the default `server.max_topics_per_connection` limit of 50. With one JWT per channel and Chrome-style request headers, the server accepted 49 short 9-byte topics, 43 four-digit order topics, 30 UUID order topics, or 12 topics at the 200-byte limit. Longer headers and cookies reduce these counts. To fit more topics, authorize them in your own Laravel endpoint and return one token minted with `Murmur::token(['private-orders.42', 'private-orders.43'])`. See the [wire protocol measurements](./wire-protocol.md#request-head-budget).

See [client authorization](./javascript-authorization.md) for token caching, retries, and custom authorizers. To accept credentials issued by your own application, [implement a subscription authorizer](./extending.md#implement-a-subscription-authorizer).
