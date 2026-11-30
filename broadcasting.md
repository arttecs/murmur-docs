# Laravel broadcasting

Broadcast Laravel events and notifications to Server-Sent Events subscribers and use toOthers() to exclude the originating connection.

## Configure the broadcast connection

Murmur registers the `murmur` broadcast connection when the application has no entry for it. You can set an application-specific entry in `config/broadcasting.php`.

Make Murmur your application's default broadcast connection in `.env`. Laravel registers the callbacks from `routes/channels.php` on the default connection and uses that connection to authorize private and presence channels.

```dotenv filename=".env"
BROADCAST_CONNECTION=murmur
```

To keep another connection as the default and send only some events through Murmur, see [use both in one application](./reverb.md#use-both-in-one-application).

Events implementing `ShouldBroadcast` publish to their Laravel channel names as SSE topics. A `Channel('news')` publishes to `news`, and a `PrivateChannel('orders.42')` publishes to `private-orders.42`. Run your Laravel queue worker if your broadcasts are queued.

A broadcast to several channels is sent as one publish request, and a channel listed twice is published once. To publish directly to several topics, call `Murmur::publishToTopics(['private-orders.42', 'private-users.7'], 'shipped', $data)`. With the `http` driver, the server validates the whole list before publishing any of it. Laravel splits a list longer than `server.max_topics_per_publish`, or one whose request exceeds `server.max_payload_bytes`, into several requests, and an earlier request stays published if a later one fails.

A failed publish throws `PublishFailed`. Before retrying, ask the exception what happened:

| Method | Meaning |
| --- | --- |
| `isSafeToRetry()` | The server did not publish anything from this call. Retrying the whole call cannot duplicate an event. |
| `hasUnknownOutcome()` | The request may have been published before the reply was lost, for example on a timeout. Retrying can deliver the event twice. |
| `acceptedTopics()` | Topics already published by earlier requests of a split call. Retry only the remaining topics. |

Configure [private channel authorization](./private-channels.md) for any `PrivateChannel`. Subscribe from the browser with the [JavaScript client](./javascript.md) or the [Laravel Echo connector](./laravel-echo.md), and assert broadcasts in tests with [`Murmur::fake()`](./testing.md).

## Exclude the sender

Use Laravel's `broadcast($event)->toOthers()` to skip the sender. Send the current [`murmur.socketId()`](./javascript.md#sender-exclusion) or `echo.socketId()` as `X-Socket-ID` on the Laravel request that triggers the broadcast. A plain connection ID skips all streams with that ID. When sharing is active, the socket ID includes a tab suffix once the group’s stream announces `tab-exclusion`, so only the acting tab skips the event. Until that announcement, including after a leader change, any available socket ID is bare and exclusion covers the whole matching group.

Pass a valid socket ID or `null` as `except` to either direct publish method. A malformed value, including an empty header, throws `InvalidArgumentException` if passed directly. Laravel’s `toOthers()` ignores malformed socket IDs.

```php
$header = request()->header('X-Socket-ID');
$socketId = is_string($header) && preg_match('/\A[0-9a-f]{32}(?:\.[0-9a-f]{16})?\z/', $header) === 1
    ? $header
    : null;

Murmur::publish('news', 'updated', ['id' => 42], except: $socketId);
Murmur::publishToTopics(['news', 'orders'], 'updated', ['id' => 42], except: $socketId);
```

When building a reconnect request yourself, pass the bare connection ID as `connection`. See [sender exclusion on the wire](./wire-protocol.md#sender-exclusion).

> [!NOTE]
> A connection ID grants no access. An authenticated user who can call an application endpoint that broadcasts with `toOthers()` can send another connection's ID in `X-Socket-ID` and hide that one event from that connection in live delivery and replay. Murmur generates IDs from 128 random bits and sends each generated ID only to its owner in `murmur.connected`. The owner then sends it in its own stream URL and Laravel request headers. Proxy and access logs can expose the ID, the same class of risk as a Pusher or Reverb socket ID, so keep it out of your [proxy logs](./reverse-proxies.md#logging-and-client-ips). Clients should reuse only server-issued IDs.

## Broadcast to presence channels

Use Laravel's `Illuminate\Broadcasting\PresenceChannel` in `broadcastOn()`. For example, `new PresenceChannel('room')` publishes to `presence-room`. Register the authorization callback under `room`. See [Presence channels](./presence-channels.md).
