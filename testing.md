# Testing Laravel applications

Test Laravel applications with Murmur’s in-memory fake and assert which topics, event names, and payloads your application publishes.

## Record publications

Call `Murmur::fake()` before exercising Laravel code that publishes events. The fake records direct publishes, streams, and broadcasts through the `murmur` connection in memory. The server can stay stopped.

```php
use Arttecs\Murmur\Facades\Murmur;
use Arttecs\Murmur\Server\Event;

$fake = Murmur::fake();

$connectionId = '0123456789abcdef0123456789abcdef';
Murmur::publish('news', 'updated', ['id' => 42], except: $connectionId);

$fake->assertPublished('news', 'updated', fn (Event $event): bool => $event->data['id'] === 42 && $event->except === $connectionId);
$fake->assertPublishedTimes('news', 'updated', 1);
$fake->assertNotPublished('news', 'removed');
```

Use `assertNothingPublished()` when no events should be sent. `published()` returns the recorded `Event` objects in publication order. If you omit the event name from `assertPublished()` or `assertNotPublished()`, the assertion considers every event on the topic. The fake can issue private subscription tokens using a fixed test secret when the application has no configured secret.

The fake records what you publish through [Laravel broadcasting](./broadcasting.md) and [streams](./streams.md). To test a custom transport, metrics store, or authorizer, use the [conformance test cases](./extending.md#test-a-custom-event-log).
