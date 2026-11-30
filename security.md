# Security

Secure Murmur SSE deployments with signed HTTP publishing, Laravel private-channel authorization, origin allowlists, and careful proxy logging.

## Deployment controls

- Keep signed HTTP publishing on a [trusted network](./production.md#reverse-proxy-and-network-access).
- Use [Laravel authorization](./private-channels.md) and the [SSE origin allowlist](./wire-protocol.md#cors).
- Keep subscription query strings and `X-Socket-ID` out of [proxy and application logs](./reverse-proxies.md#logging-and-client-ips).
- Read [metrics](./metrics.md) through server methods or a configured store.

## Subscription credentials

The fetch transport sends subscription tokens in JSON request bodies. GET subscriptions, including EventSource fallback, put tokens in the query string. Keep request bodies, subscription query strings, and control authorization headers out of logs. The control credential authorizes live changes and, when enabled, whispers for the stream that issued it. Adding a private or presence topic still requires a grant that covers it.

With the default relay limits, around 50 open public streams sending changes at the per-stream limit can use one node's outbound relay budget. This causes reconnects and does not itself discard any events. Normal replay and retention rules still apply.

## Shared browser connections

Use [tab sharing](./javascript.md#share-one-connection-between-tabs) only for tabs on the same origin that represent the same authenticated user and authorization context. The leader’s options apply to all group subscriptions. The derived key ignores credentials, including `auth` headers, `authorizer`, and bearer tokens. Set a per-user key if tabs on the same origin can carry different credentials, and use distinct keys for different authorization contexts.

The BroadcastChannel carries subscription requests, stream frames and connection status, presence rosters, authorization outcomes, and whisper messages and results. The leader keeps authorization tokens and the stream control credential local. Treat same-origin scripts as trusted because they can join the channel. A group key identifies a group and provides no access control.

For sender exclusion, read `except_tab` from the top-level SSE envelope. Murmur sets that field when forwarding to a matching connection. A publisher can request exclusion through `except`. Payload fields under `data` have no effect on client filtering.

## Presence and client events

Every `presence-*` subscription needs an authorized member, including on a server with presence tracking disabled and when a client requests the topic through its public channel API. Older Murmur servers treated the prefix as public. The default authorizer requires a signed token. If you replace it, verify the credential and return the authorized identity in the grant. Only trusted server code should choose the member ID and info.

A member claim contains only `id` and optional `info`. The ID must be valid UTF-8, 1–128 bytes, without Unicode control characters. The JSON decoder uses a depth limit of 32 for members. The byte limit applies to the encoded claim, including the ID. Event names under `murmur.presence.*` are reserved. Restrict direct Redis writes to trusted processes. The Redis reader accepts internal presence transitions from the stream.

A whisper requires the stream's control credential and current token coverage for the subscribed private or presence topic. Keep the header out of logs. The server creates the outer `whisper: true` marker and derives `member` from the stream's verified grant. A publisher can use a `client-` event name for a normal broadcast, with its payload nested in `data`. The prefix is a naming convention. The server-set envelope distinguishes whispers.

Separate budgets limit each stream, accepted sends per owner node, forwarded sends per entry node, and forwarded request admission per sending node on the built-in Redis relay. Forwarding also rate-limits by stream at the entry node. See [configuration](./configuration.md#presence-and-client-events) and [Redis client events](./redis.md#client-events).

## Supported Versions

Murmur has not reached 1.0. Security fixes are released for the latest minor version only.

## Reporting a Vulnerability

Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.

Report them privately through GitHub: open the [Security tab](https://github.com/arttecs/murmur/security/advisories/new) of this repository and choose "Report a vulnerability".

If you cannot use GitHub's private reporting, email [security@arttecs.com](mailto:security@arttecs.com?subject=%5BMURMUR%5D). The subject must start with `[MURMUR]` so the report is routed correctly.

Include as much of the following as you can:

- the affected version of `arttecs/murmur` or `@arttecs/murmur`, and the PHP, Laravel, and Redis versions in use;
- the relevant configuration (driver, allowed origins, whether metrics persistence or lifecycle events are enabled), without secrets;
- the steps or a proof of concept that reproduces the problem;
- the impact you expect an attacker to achieve.

You should receive an acknowledgement within five working days. Once the report is confirmed, a fix is prepared privately, released, and credited to you in the advisory unless you prefer otherwise.

## Scope

Reports of particular interest:

- bypassing subscription authorization, or reading events from a topic a token does not grant;
- forging or replaying signed `POST /publish` requests;
- cross-origin access that ignores `allowed_origins`;
- denial of service against the server process from an unauthenticated client beyond the documented connection, topic, and buffer limits;
- code execution or information disclosure through the worker process.

Misconfiguration that the documentation warns against (for example exposing the signing secret) is not treated as a vulnerability in the package.
