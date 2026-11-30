# Extending Murmur

Extend Murmur with custom publishers, event logs, metrics stores, or subscription authorizers that fit its ReactPHP server and Laravel integration.

## Register custom implementations

Implement `Contracts\Publisher` and `Contracts\EventLog` for an event transport. A publisher can also implement `Contracts\PublishesToManyTopics` to send one event to several topics in a single operation; without it, Murmur calls `publish()` once per topic. Implement `Contracts\MetricsStore` to store per-node snapshots, or `Contracts\SubscriptionAuthorizer` to verify application-issued subscription credentials. Register the implementations in a Laravel service provider's `boot()` method.

```php
use App\Murmur\ExampleEventLog;
use App\Murmur\ExampleMetricsStore;
use App\Murmur\ExamplePublisher;
use App\Murmur\ExampleSubscriptionAuthorizer;
use Arttecs\Murmur\Contracts\EventLog;
use Arttecs\Murmur\Contracts\MetricsStore;
use Arttecs\Murmur\Contracts\Publisher;
use Arttecs\Murmur\Contracts\SubscriptionAuthorizer;
use Arttecs\Murmur\Facades\Murmur;
use Illuminate\Contracts\Foundation\Application;

Murmur::extend(
    'example',
    fn (Application $app): Publisher => $app->make(ExamplePublisher::class),
    fn (Application $app): EventLog => $app->make(ExampleEventLog::class),
);

Murmur::extendMetrics('reports', fn (Application $app): MetricsStore => $app->make(ExampleMetricsStore::class));

Murmur::authorizeSubscriptionsUsing(
    fn (Application $app): SubscriptionAuthorizer => $app->make(ExampleSubscriptionAuthorizer::class),
);
```

Set `MURMUR_DRIVER=example` and, independently, `MURMUR_METRICS_STORE=reports` to use those implementations. Names may contain lowercase ASCII letters, digits, underscores, and hyphens. The built-in event driver names are `http` and `redis`. The built-in metrics store names are `database`, `redis`, and `cache`.

Laravel calls the `Publisher` to send events. `murmur:serve` uses the `EventLog` for live delivery and replay. Event log methods and callbacks run in the server's event loop and must never block. Return ReactPHP promises from `since()` and `ready()` and keep `healthy()` a cheap synchronous check. Metrics store writes run in the separate Artisan worker. A store's `put()` replaces one node's snapshot, `all()` returns snapshots keyed by node, and `forget()` removes a node.

Select a registered transport with `MURMUR_DRIVER`, as listed under [transport and URLs](./configuration.md#transport-and-urls). The built-in transports are `http` and [`redis`](./redis.md). The default authorizer verifies the tokens described in [private channels](./private-channels.md), and the built-in metrics stores are described in [metrics](./metrics.md#store-snapshots-for-laravel).

## Implement a subscription authorizer

The subscription authorizer factory builds an object when `murmur:serve` creates the server. Its `authorize(?string $token, array $topics)` method runs in that server process's event loop and must be non-blocking. It receives the requested topics and one distinct token at a time, or `null` when the request contains no token. Cache or bound authorization I/O for up to `server.max_topics_per_connection` calls per request. Resolve a ReactPHP promise with an immutable `Server\Auth\Grant` containing a list of valid topic names and a positive Unix expiry in seconds. Reject with `Exceptions\InvalidToken` for invalid credentials. The server checks whether the grants cover each requested private or presence topic. Use a token format without commas. With no custom factory, the server verifies Murmur's HS256 JWTs. Laravel's broadcasting endpoint, `Murmur::token()`, and private stream URLs still issue Murmur JWTs, so configure clients and the authorizer to use compatible credentials.

For a live change without tokens, the server calls the authorizer once with `null` and the requested public topics, if any. It checks private and presence topics against unexpired grants already held on the stream.

For a presence topic, the grant must include a valid member. After verifying the credential and access, resolve the promise with a grant such as this one.

```php
use Arttecs\Murmur\Server\Auth\Grant;
use Arttecs\Murmur\Server\Auth\Member;

return \React\Promise\resolve(
    new Grant(['presence-room'], $expiresAt, new Member($userId, ['name' => $name])),
);
```

Use a string for `$userId`, and treat it as stable for the lifetime of the subscription. The server enforces the [member limits](./security.md#presence-and-client-events).

## Implement a subscription relay

Implement `Contracts\SubscriptionRelay` to deliver changes between server nodes. Register it with `Murmur::relayUsing()` using a factory that receives the Laravel application and returns a relay.

- `listen(string $node, callable $handler)` registers a synchronous handler on the local 16-character lowercase hexadecimal node address. Requests and replies are JSON-safe arrays. Drop a request if the handler throws.
- `send(string $node, array $request, float $timeoutSeconds)` delivers only to the addressed node and accepts replies only from that node. Return a promise that resolves to the reply or to `null` promptly when unreachable or at the deadline when unanswered. The method must never throw or reject.
- `healthy()` reports whether the local listener can receive requests, without I/O.
- `close()` stops delivery, resolves pending sends with `null`, and releases resources. Repeated calls are safe.

Murmur authenticates relay messages. Keep write access to the transport restricted to trusted parties. Extend `Testing\SubscriptionRelayConformanceTestCase` and implement `makeRelay(): SubscriptionRelay` to check your relay against the package contract.

With client events enabled, a custom relay requires Redis fan-out. Forwarded whispers share the custom transport with subscription changes. Preserve the signed request and reply messages and their deadlines.

## Test a custom event log

Run the packaged PHPUnit suites against your implementations. Extend `Testing\EventLogConformanceTestCase` and provide a new empty log with the supplied loop and a writer that appends into that log's backend. The fixture must trim to the requested capacity and return the assigned `EventId` directly or through a promise.

Event logs sample the tail before querying replay history and return it even when the topic list is empty. An empty topic list returns no events, and an empty log returns a null tail. Return events through the sampled tail and apply the optional `since()` event filter before counting results against the limit.

> [!CAUTION]
> Deliver events to listeners in strictly increasing identifier order across all topics, including when listeners subscribe to the same log at different times. Each tail sample must be at or after every event already delivered to listeners when the sample is taken. The server uses that order and tail to assign attachment and heartbeat cursors. An idle subscription can silently skip events if the driver violates these guarantees.

```php
use App\Tests\Support\EventLogFixture;
use Arttecs\Murmur\Testing\EventLogConformanceTestCase;
use React\EventLoop\LoopInterface;

class ExampleEventLogTest extends EventLogConformanceTestCase
{
    protected function createEventLog(int $capacity, LoopInterface $loop): array
    {
        $fixture = new EventLogFixture($capacity, $loop);

        return [$fixture->log(), $fixture->append(...)];
    }
}
```

## Test a metrics store or authorizer

For a metrics store, extend `Testing\MetricsStoreConformanceTestCase` and implement `createMetricsStore(): MetricsStore` to return an empty, isolated store for each test. For a token-based authorizer, extend `Testing\SubscriptionAuthorizerConformanceTestCase` and supply the authorizer and its valid, malformed, and expired token fixtures. Use the fixture loop for asynchronous authorization and test your missing-token policy in your own suite. All four suites use plain PHPUnit.

## Preserve sender exclusions in an event log

`Arttecs\Murmur\Server\Event` keeps the original socket ID in `$except`. Its nullable read-only properties `$exceptConnection` and `$exceptTab` expose the parsed parts. `excludes(string $connectionId): bool` returns true only when the event should be skipped for the entire connection. A tab exclusion still delivers to the matching stream so the server can mark the frame.

Custom event logs must preserve both parts through live delivery and replay. The `Arttecs\Murmur\Testing\EventLogConformanceTestCase` includes `test_preserves_tab_exclusions_in_live_delivery_and_replay()` alongside the connection exclusion test.
