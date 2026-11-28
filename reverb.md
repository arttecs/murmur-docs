# Murmur and Laravel Reverb

Run Murmur alongside Laravel Reverb in one application, see which features belong on each connection, and configure both broadcasters.

## Two connections, two jobs

Murmur and Reverb are both long-running servers that deliver Laravel broadcasts to browsers, and they work side by side. Laravel treats each one as a broadcast connection, so an application can use both and pick a connection for each event.

Reverb speaks the Pusher protocol over WebSockets, which carry messages in both directions. Murmur speaks [Server-Sent Events](./server-sent-events.md) over HTTP, which carry events from the server to the browser and can replay what a client missed.

| Feature | Connection |
| --- | --- |
| Public and private channels | Either |
| Presence channels | Reverb |
| Client events (whispers) | Reverb |
| Several apps on one server | Reverb |
| Replay of events missed while offline | Murmur |
| Named [streams](./streams.md) with an end marker | Murmur |

## What belongs on Reverb

A presence channel knows who is subscribed right now and tells every member when someone joins or leaves. You need one when the interface shows other people:

- The list of people online in a chat room.
- Avatars of everyone viewing the same document.
- A warning that a colleague is editing the same record.
- A viewer count on a live stream or auction.
- A lobby that shows who has joined before a game or meeting starts.
- A support console that shows whether the customer is still on the page.

These features often come with client events, such as a typing indicator or a shared cursor, which browsers send to each other over the WebSocket.

## What belongs on Murmur

Murmur covers features where the server informs the client:

- Notifications and unread counters.
- Order, payment, and delivery status.
- Progress of queued jobs, imports, and exports.
- Live feeds, tickers, and dashboards.
- Text streamed from a language model.

When the user acts, the browser sends a regular HTTP request and Laravel broadcasts the result.

Murmur's [lifecycle events](./lifecycle.md) report connections that open and close. They are best-effort and do not provide presence.

## Use both in one application

### Give each server its own port

Both servers listen on port 8080 by default. Change one of them, and keep the Murmur URLs in step.

```dotenv filename=".env"
BROADCAST_CONNECTION=reverb

MURMUR_PORT=8081
MURMUR_PUBLIC_URL=http://127.0.0.1:8081
MURMUR_PUBLISH_URL=http://127.0.0.1:8081
```

### Choose the connection for each event

Events use the default connection unless they name another one.

```php
use Illuminate\Broadcasting\InteractsWithBroadcasting;
use Illuminate\Contracts\Broadcasting\ShouldBroadcast;

class OrderShipped implements ShouldBroadcast
{
    use InteractsWithBroadcasting;

    public function __construct(public Order $order)
    {
        $this->broadcastVia('murmur');
    }
}
```

### Authorize private channels on the second connection

`Broadcast::channel()` and Laravel's `/broadcasting/auth` route work with the default connection only. Register the other connection's channels on that connection and give it its own authorization route, which issues the tokens described in [private channels](./private-channels.md).

```php filename="routes/channels.php"
use App\Models\Order;
use App\Models\User;
use Illuminate\Support\Facades\Broadcast;

Broadcast::connection('murmur')->channel('orders.{orderId}', function (User $user, int $orderId) {
    return $user->id === Order::findOrNew($orderId)->user_id;
});
```

```php filename="routes/web.php"
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Broadcast;
use Illuminate\Support\Facades\Route;

Route::post('/broadcasting/auth/murmur', function (Request $request) {
    return Broadcast::connection('murmur')->auth($request);
})->middleware('auth');
```

A channel registered on one connection is not authorized through the other. If the same channel name is used on both, register it on both.

### Create one Echo instance per server

The second instance uses the [Murmur Echo connector](./laravel-echo.md).

```js
import Echo from 'laravel-echo'
import Pusher from 'pusher-js'
import { MurmurConnector } from '@arttecs/murmur/echo'

window.Pusher = Pusher

export const reverb = new Echo({
  broadcaster: 'reverb',
  key: import.meta.env.VITE_REVERB_APP_KEY,
  wsHost: import.meta.env.VITE_REVERB_HOST,
  wsPort: import.meta.env.VITE_REVERB_PORT,
  wssPort: import.meta.env.VITE_REVERB_PORT,
  forceTLS: import.meta.env.VITE_REVERB_SCHEME === 'https',
  enabledTransports: ['ws', 'wss'],
})

export const murmur = new Echo({
  broadcaster: MurmurConnector,
  url: 'http://127.0.0.1:8081/sse',
  authEndpoint: '/broadcasting/auth/murmur',
})
```

### Send the right socket ID

`toOthers()` excludes the connection named in the request's `X-Socket-ID` header, and that ID has to belong to the server that delivers the event. Each Echo instance installs request interceptors that set this header on axios, Vue, jQuery, and Turbo requests, so two instances overwrite each other.

If only one connection broadcasts with `toOthers()`, pass `withoutInterceptors: true` to the other Echo instance. If both do, pass it to both instances and set the header on each request with the ID of the instance that receives the broadcast.

```js
axios.post('/orders/42/ship', {}, { headers: { 'X-Socket-ID': murmur.socketId() } })
```

Murmur ignores a socket ID that is not one of its [connection IDs](./broadcasting.md#exclude-the-sender). A Murmur broadcast that arrives with a Reverb socket ID is delivered to every subscriber, including the sender.

If your application uses none of the Reverb features above and you prefer to run one server, [Migrating from Laravel Reverb](./migrate-from-reverb.md) describes that option.
