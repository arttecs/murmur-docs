# Quick start

Start the Murmur SSE server locally, open a public subscription with curl, and publish a Laravel event to see it arrive in the stream.

Complete the [installation](./installation.md) before starting the server.

## Start Murmur

Start the server from your Laravel application directory.

```sh
$ php artisan murmur:serve
```

The default address is `http://127.0.0.1:8080`. To override the bind address for a single invocation, use `--host` and `--port`. Update `MURMUR_PUBLIC_URL` when the public address changes. Update `MURMUR_PUBLISH_URL` when the address Laravel uses for HTTP publishing changes.

```sh
php artisan murmur:serve --host=127.0.0.1 --port=8081
```

## Open an SSE subscription

Subscribe to the public `news` topic in a second terminal.

```sh
curl -N 'http://127.0.0.1:8080/sse?topics=news'
```

A new subscription receives a reconnect interval, a connection ID, and an attach marker.

```text
retry: 3000

event: murmur.connected
data: {"connection_id":"0123456789abcdef0123456789abcdef","protocol":1}

event: murmur.attached
data: {}

```

The server then sends a [heartbeat](./wire-protocol.md#frames) every 20 seconds by default to keep the connection open.

## Publish an event

Publish an event to the `news` topic from your Laravel application.

~~~php
use Arttecs\Murmur\Facades\Murmur;

Murmur::publish('news', 'updated', ['title' => 'New release']);
~~~

The subscription receives the event in the [wire format](./wire-protocol.md#frames).

```text
id: 1710000000000-0
event: updated
data: {"topic":"news","data":{"title":"New release"}}

```

To listen from a browser, set up the [JavaScript client](./javascript.md).

Next, [broadcast Laravel events](./broadcasting.md), restrict them with [private channels](./private-channels.md), and prepare the server for [production](./production.md).
