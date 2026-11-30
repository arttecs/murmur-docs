# Compatibility and versioning

Check which PHP interfaces Murmur covers with semantic versioning and what its SSE protocol, HTTP driver, and Redis driver support.

## Version 1 limits

- Murmur supports SSE subscriptions. The HTTP and Redis drivers support [presence channels](./presence-channels.md) and opt-in [client events](./configuration.md#presence-and-client-events). WebSockets are unsupported.
- The `http` driver runs on a single Murmur node and keeps its bounded history in memory. Restarting that node clears its history. The [`redis` driver](./redis.md) supports multiple Murmur nodes with a shared history in Redis.
- With the `http` driver and the default cursor margin, a stream created during the server's first second may receive a spurious `murmur.gap` event because its initial cursor predates the in-memory history.

A client sharing a connection can use tab-scoped sender exclusion when the server advertises `tab-exclusion`. With an older server it uses a plain connection ID, so sender exclusion covers the whole group. See [Redis sender exclusion during upgrades](./redis.md#sender-exclusion-during-upgrades).

A Laravel publisher on v0.1.3 ignores a tab-suffixed socket ID in `toOthers()`, so every subscribed tab receives the event, including the sender. Passing a suffixed ID directly to that version’s `Murmur::publish()` throws `InvalidArgumentException`. Upgrade Laravel publishers before SSE nodes. When rolling back, roll back SSE nodes first.

## Public API

Semantic versioning covers the `Murmur` facade and the public methods of `MurmurManager`, the `MurmurServiceProvider` class name, the types in `Contracts\` and `Exceptions\` (see [Extending Murmur](./extending.md)), configuration keys and environment variables, and public Artisan command names and options.

It also covers `Events\ConnectionOpened`, `Events\ConnectionClosed`, `Server\Server`, `Server\ServerConfig`, `Server\Auth\Grant`, `Server\Auth\Member`, `Server\Metrics` (`snapshot()`, `value()`, `toPrometheus()`, and `names()`), `Server\Event`, `Server\EventId`, `Server\Replay`, `Stream`, the classes in `Testing\`, and the [wire protocol](./wire-protocol.md).

The lifecycle recorder, worker, worker configuration, and hidden `murmur:worker` command are internal.

## Contributing

Bug reports and pull requests are welcome. Read the [contributing guide](https://github.com/arttecs/murmur/blob/main/CONTRIBUTING.md) for the development setup, the checks CI runs, and the coding standards. Participation is governed by the [code of conduct](https://github.com/arttecs/murmur/blob/main/CODE_OF_CONDUCT.md). Changes are recorded in the [changelog](https://murmur.arttecs.com/docs/changelog/).

### JavaScript package development

- The build and test tooling requires Node.js `^22.18.0 || ^24.11.0 || >=26.0.0`.
- `npm test` runs the unit tests.
- `npm run test:integration` runs the client against the real Murmur server. It requires PHP on `PATH` and `composer install` at the repository root.
- `npm run build` builds the ESM package and its TypeScript declarations.
