# Installation and requirements

Install Murmur in a Laravel application with Composer, publish its configuration, and set the shared secret and event server URLs.

## Requirements

Murmur requires PHP 8.3 or later and Laravel 12 or 13. The server runs on Linux and macOS; Windows is not supported.

## Install the package

```sh
composer require arttecs/murmur
php artisan murmur:install
```

The installer publishes `config/murmur.php`, fills in a missing or blank `MURMUR_SECRET` in `.env`, and sets `BROADCAST_CONNECTION=murmur`. If another broadcaster is configured, the installer asks before changing it. In non-interactive mode it keeps the existing broadcaster unless you pass `--force`. That flag also allows replacing the published configuration. For private channels, the installer points you to Laravel's broadcasting setup if the auth route is missing.

> [!NOTE]
> Laravel and every Murmur server must share the same signing secret of at least 32 bytes. The installer generates a 64-character hexadecimal secret and stores it in `.env`. It adds blank placeholders for the secret and origin allowlist to an existing `.env.example` when needed. If `MURMUR_ALLOWED_ORIGINS` is missing or blank, the installer adds and prints the origin of a valid HTTP or HTTPS `APP_URL` from `.env`. For a loopback origin, it reminds you to add a development page served from another port, such as a Vite dev server.

To keep another broadcaster such as Laravel Reverb as the default, see [use both in one application](./reverb.md#use-both-in-one-application). Every setting is listed in the [configuration reference](./configuration.md).

Continue to the [quick start](./quick-start.md) to open your first subscription.
