# Migrating from Laravel Reverb

Migrate from Laravel Reverb to Murmur by switching the broadcast connection and Laravel Echo transport while keeping your authorization route.

## Switch to SSE

Murmur also runs [alongside Reverb](./reverb.md). To run one server, check the presence and client-event differences below.

Keep your Laravel broadcast events, `routes/channels.php` authorization callbacks, and `Channel`, `PrivateChannel`, and `PresenceChannel` classes. Set `BROADCAST_CONNECTION=murmur` and start `php artisan murmur:serve`. The app and server use one `MURMUR_SECRET` in place of the Reverb app ID, key, and secret. See [Laravel broadcasting](./broadcasting.md) and [private channels](./private-channels.md).

Replace the Pusher-compatible browser transport with `@arttecs/murmur`. If your frontend uses Laravel Echo, use the [Murmur Echo connector](./laravel-echo.md). Keep the same Laravel `/broadcasting/auth` route and guards you used with Reverb. Murmur returns a subscription token for the authorized channel.

Keep sending `X-Socket-ID` for Laravel's `toOthers()` and use the value from the Murmur Echo connector. If you enable [tab sharing](./javascript.md#share-one-connection-between-tabs), a server with `tab-exclusion` skips the acting tab while delivering to the others. See [connection planning](./production.md#event-loops-and-connection-limits) when sizing the new server.

## Configuration mapping

| Setting | Reverb | Murmur |
| --- | --- | --- |
| Default broadcast connection | `BROADCAST_CONNECTION=reverb` | `BROADCAST_CONNECTION=murmur` |
| Server bind address and port | `REVERB_SERVER_HOST`, `REVERB_SERVER_PORT` | `server.host` and `server.port` via `MURMUR_HOST` and `MURMUR_PORT` |
| URL Laravel uses to publish | `REVERB_SCHEME`, `REVERB_HOST`, `REVERB_PORT` | `publish_url` via `MURMUR_PUBLISH_URL` in HTTP mode |
| Address the browser connects to | `VITE_REVERB_SCHEME`, `VITE_REVERB_HOST`, `VITE_REVERB_PORT` in the usual Echo setup | `public_url` via `MURMUR_PUBLIC_URL` for stream URLs. Use the same public base URL in the browser configuration. |
| Browser origin allowlist | App-level `allowed_origins` in `config/reverb.php` | `server.allowed_origins` via `MURMUR_ALLOWED_ORIGINS`. The default allows requests without an `Origin` header and requests from the origin of `MURMUR_PUBLIC_URL`. Enter complete origins, including the scheme and any non-default port. |
| Open client connection cap | `REVERB_APP_MAX_CONNECTIONS` | `server.max_connections` via `MURMUR_MAX_CONNECTIONS` |
| Multi-node event delivery | `REVERB_SCALING_ENABLED=true` and Redis connection settings | `MURMUR_DRIVER=redis`, `MURMUR_REDIS_URL`, and `MURMUR_REDIS_CONNECTION` |

See the [Reverb configuration reference](https://github.com/laravel/docs/blob/13.x/reverb.md) and [default Reverb settings](https://github.com/laravel/reverb/blob/main/config/reverb.php).

## Server events and limitations

Reverb dispatches `ChannelCreated`, `ChannelRemoved`, `MessageReceived`, `MessageSent`, and `ConnectionPruned` in its server process. Synchronous listeners run there. `ConnectionPruned` covers stale connections removed by the periodic pruning job. Reverb prints connection establishment and closure only with `reverb:start --debug`. By default it uses a null logger. Murmur has no equivalents for Reverb's channel, message, or pruning events. For best-effort notifications about authorized SSE streams, enable Murmur's [lifecycle events](./lifecycle.md) and listen for `ConnectionOpened` and `ConnectionClosed` in its separate Artisan worker. [Reverb events](https://github.com/laravel/reverb/tree/68dbcd38fdcb4147c7043c4c844156f42d880264/src/Events) and [debugging](https://laravel.com/docs/reverb#debugging).

Multiple apps and a Pusher-compatible HTTP API are unsupported.

### Presence channels

Keep `Echo.join(name)` and the `here`, `joining`, and `leaving` callbacks. Murmur authorizes with signed member tokens. Each user ID appears once across streams. Member info stays fixed until the member fully leaves, and the last stream leaving starts a configurable grace period. Murmur sends no separate `me` field. A new ID can receive `full` while ordinary broadcasts continue. Use your application identity for the current user and handle presence errors through the channel's `error()` callback. See [Presence channels](./presence-channels.md) and [Echo callback payloads](./laravel-echo.md#presence-channels).

### Client events (whispers)

Enable `MURMUR_CLIENT_EVENTS` and live subscriptions, then keep `whisper()` and `listenForWhisper()` on private and presence channels. Use `listenForWhisper('x', callback)` to receive whispers. Murmur routes `listen('.client-x')` to ordinary broadcasts only. Each send uses HTTP and is best effort. See [client events](./laravel-echo.md#client-events).
