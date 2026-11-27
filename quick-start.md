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

A public subscription receives a reconnect interval, a connection ID, and an attach marker. The server sends a heartbeat every 20 seconds by default. A numbered `murmur.heartbeat` control frame keeps a live subscription's replay cursor current even when its topics are quiet. The server sends a comment heartbeat when it has no position that can safely advance the cursor.

```sh
curl -N 'http://127.0.0.1:8080/sse?topics=news'
```

## Publish an event

Publish an event to the `news` topic from your Laravel application.

~~~php
use Arttecs\Murmur\Facades\Murmur;

Murmur::publish('news', 'updated', ['title' => 'New release']);
~~~

The subscription receives an `updated` event in the [wire format](./wire-protocol.md#frames). To listen from a browser, set up the [JavaScript client](./javascript.md).
