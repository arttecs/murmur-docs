# Laravel broadcasting

Broadcast Laravel events and notifications to Server-Sent Events subscribers and use toOthers() to exclude the originating connection.

## Configure the broadcast connection

Murmur registers the `murmur` broadcast connection when the application has no entry for it. You can set an application-specific entry in `config/broadcasting.php`.

Make Murmur your application's default broadcast connection in `.env`. Laravel registers the callbacks from `routes/channels.php` on the default connection and uses that connection to authorize private channels.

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

Use Laravel's `broadcast($event)->toOthers()` to skip the sending subscription. Send the ID from the `murmur.connected` event in the `X-Socket-ID` header on the Laravel request that triggers the broadcast. Pass the same ID as `connection` on reconnect to keep the exclusion in replay. For a direct publication, pass the ID as the fourth argument to `Murmur::publish()`. The JavaScript client exposes the ID as [`murmur.socketId()`](./javascript.md#sender-exclusion).

> [!NOTE]
> A connection ID grants no access. An authenticated user who can call an application endpoint that broadcasts with `toOthers()` can send another connection's ID in `X-Socket-ID` and hide that one event from that connection in live delivery and replay. Murmur generates IDs from 128 random bits and sends each generated ID only to its owner in `murmur.connected`. The owner then sends it in its own stream URL and Laravel request headers. Proxy and access logs can expose the ID, the same class of risk as a Pusher or Reverb socket ID, so keep it out of your [proxy logs](./production.md#nginx). Clients should reuse only server-issued IDs.
