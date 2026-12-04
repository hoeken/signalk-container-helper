# API reference

## Exports

| Export                                                  | Purpose                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ManagedContainer`                                      | Full lifecycle: `start`, `stop`, `applyUpdate`, `checkForUpdate`, `getState`, `getStateDetail`, `getInfo`, `resolveAddress`, `getLogs`, `registerUpdateRoutes`                                                                                                                                                |
| `AdoptedContainer`                                      | Update registration + checks for externally-managed containers                                                                                                                                                                                                                                                |
| `getContainerManager()`                                 | Read the `globalThis.__signalk_containerManager` global                                                                                                                                                                                                                                                       |
| `waitForContainerManager(opts)`                         | Two-phase wait (manager present → runtime settled); returns `{ manager, runtime }` so the two failure modes get distinct messages                                                                                                                                                                             |
| `resolveMount(manager, opts)`                           | Translate an absolute host path into a mountable `{ source, containerPath, subPath }` — how you mount **your own** plugin's data dir (see [Mounting your plugin's own data directory](mounts-and-devices.md#mounting-your-plugins-own-data-directory))                                                        |
| `resolveEndpoint(opts)`                                 | Resolve the base URL for a managed container or a self-hosted service — pass the RAW `managedContainer` value (`undefined` means managed)                                                                                                                                                                     |
| `waitForEndpointReady(ep, opts)`                        | Wait until a resolved endpoint answers 2xx. One attempt unless `retry` is given                                                                                                                                                                                                                               |
| `isManagedMode(value)`                                  | The `!== false` rule, named — for route guards and status fields                                                                                                                                                                                                                                              |
| `resolveContainerEndpoint(manager, name, port, debug?)` | `host:port` for a container port, or null. Resolver first, then `listContainers()` port bindings; never throws                                                                                                                                                                                                |
| `matchContainerInfo(list, name)`                        | Find the live container for an unprefixed managed name, honouring `unprefixedName` and any namespace prefix                                                                                                                                                                                                   |
| `normalizeExternalUrl(raw)`                             | Normalise operator-typed input into a base URL (scheme defaulted, trailing slash stripped, path discarded); `null` when unusable                                                                                                                                                                              |
| `managedModeSchema(opts)`                               | The two config fields as plain JSON Schema + matching defaults (`signalk-container-helper/schema`)                                                                                                                                                                                                            |
| `waitForHttpReady(url, opts)`                           | Poll until 2xx or deadline (throws)                                                                                                                                                                                                                                                                           |
| `retryForever(fn, opts)`                                | Retry until success — 15s doubling to a 120s ceiling, no attempt cap. `ManagedContainer` takes it as `readinessRetry`; exported standalone for work this library does not manage                                                                                                                              |
| `updateImageAfterPluginUpdate(opts)`                    | After your plugin was updated, bring a container on a floating tag such as `latest` to the latest release once, on a free link (see [Updating the image after a plugin update](managed-container.md#updating-the-image-after-a-plugin-update))                                                                |
| `probeHostDevice(manager, path)`                        | Whether the host has a device, with its node names and groups; `null` when unknown                                                                                                                                                                                                                            |
| `listHostSerialDevices(manager)`                        | The host's `/dev/serial/by-id` links as full paths; `[]` when none, `null` when unknown                                                                                                                                                                                                                       |
| `watchHostDevice(opts)`                                 | Poll a host device while its container is unhealthy or not started; reports `unplugged`, `pluggedIn`, `stuck` (see [USB devices that come and go](mounts-and-devices.md#usb-devices-that-come-and-go))                                                                                                        |
| `anySignal(signals)`                                    | Compose several `AbortSignal`s into one that aborts when any does (`undefined` when none are given)                                                                                                                                                                                                           |
| `probeHttpHealth(url, opts)`                            | Retrying liveness probe with slow-response detection (never throws)                                                                                                                                                                                                                                           |
| `fetchWithTimeout(url, opts)`                           | `fetch` with an `AbortController` timeout                                                                                                                                                                                                                                                                     |
| `throwIfAborted(signal)`                                | Throw `ContainerHelperError` `cancelled` if the signal has fired — the check the lifecycle methods run between steps                                                                                                                                                                                          |
| `startSafely(app, fn)`                                  | Sync wrapper for async plugin startup — Signal K does not await `start()`                                                                                                                                                                                                                                     |
| `isValidImageTag(tag)`                                  | Tag guard (`IMAGE_TAG_PATTERN`)                                                                                                                                                                                                                                                                               |
| `classifyTag(tag)`                                      | `semver`, `floating` or `unknown`, as signalk-container classifies an image tag                                                                                                                                                                                                                               |
| `errMsg(err)`                                           | Normalize unknown errors to strings                                                                                                                                                                                                                                                                           |
| `ContainerHelperError`                                  | Typed error with `code` and `reported`                                                                                                                                                                                                                                                                        |
| Types                                                   | Local mirror of signalk-container's public API — `ContainerManagerApi`, `ContainerConfig`, `EnsureRunningOptions`, `UpdateServiceApi`, … — its shapes are checked against `signalk-container/types` (≥ 1.38.0) by the typecheck in `npm test`, its JSDoc is not. Feature-detected members stay optional here. |

### `signalk-container-helper/tls`

Node only; see [Serving the app over HTTPS](https.md).

| Export                               | Purpose                                                                                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stageSignalkCertificate(app, dir?)` | Copy Signal K's certificate (with the certificates in `ssl-chain.pem`) and key to `dir`, default `<dataDir>/tls`; `null` when Signal K has none    |
| `removeStagedCertificate(dir)`       | Remove the copy                                                                                                                                    |
| `stagedCertificateDigest(dir)`       | Digest of the staged files, `""` when there are none                                                                                               |
| `fetchUnverified(url, init?)`        | `GET` for the container's own address: `http:` through `fetch`, `https:` without verifying the certificate, following redirects on the same origin |
| `CERTIFICATE_FILE`, `KEY_FILE`       | The file names inside `dir`                                                                                                                        |

## Error codes

`ContainerHelperError.code` values thrown by `start()` / `applyUpdate()`:

| Code                  | Meaning                                                                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manager-unavailable` | signalk-container never published its API within the budget                                                                                                                                   |
| `no-runtime`          | Manager present, but no podman/docker was detected                                                                                                                                            |
| `invalid-tag`         | Tag failed the `IMAGE_TAG_PATTERN` guard                                                                                                                                                      |
| `address-unresolved`  | No host:port could be found for the readiness port                                                                                                                                            |
| `not-ready`           | The app never answered its health URL before the deadline                                                                                                                                     |
| `ensure-failed`       | signalk-container's `ensureRunning` rejected in `start()`: it could not create or start the container                                                                                         |
| `pull-failed`         | `applyUpdate()` could not pull the tag (see [Pulling on an update](managed-container.md#pulling-on-an-update)); the container was left as it was                                              |
| `recreate-failed`     | signalk-container's `recreate` (or, before 1.12.0, `remove`) rejected in `applyUpdate()`; the container may be gone — apply the update again                                                  |
| `recreate-limbo`      | Legacy update path removed the container but recreation failed — retry applies                                                                                                                |
| `cancelled`           | The signal fired, a newer operation retired a retrying `start()`, or a `stop()` or `start()` overtook an update (see [Cancelling an operation](managed-container.md#cancelling-an-operation)) |
| `tag-mismatch`        | `applyUpdate()` with `ifTag`: the container is not known to run that tag (an operator moved it, or a start or update failed to bring it up); nothing changed                                  |
| `invalid-option`      | An option could not produce sane behaviour — e.g. a non-finite or negative `retryForever` delay bound                                                                                         |
| `unsupported-manager` | `resolveMount` needs `resolveHostPath` (signalk-container 1.7.0+)                                                                                                                             |
| `path-unreachable`    | `resolveMount` found no Signal K mount covering the requested host path, so the host runtime cannot reach it                                                                                  |

Errors thrown by the lifecycle methods have already been surfaced through
`app.setPluginError` (`reported: true`; a `cancelled` one is only flagged, not
shown), so `startSafely` won't report them twice. That covers signalk-container
rejecting a call too: its error arrives wrapped in one of the codes above, with
its message in the text. What your own `buildConfig` or `resolveTag` throws
passes through as it is. `resolveMount` is the exception: it takes no `app`, so
its errors carry `reported: false` and `startSafely` is what surfaces them.

An `applyUpdate()` that rejects with `recreate-failed` or `recreate-limbo` got
as far as the recreate, so the container may have changed. Any other rejection,
`pull-failed` and `cancelled` among them, left the container as it was.

## Version compatibility

The helpers feature-detect newer signalk-container capabilities:

| Capability                                             | Floor  | Fallback behavior                                                                                                                                     |
| ------------------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whenReady()`                                          | 1.6.0  | polls `getRuntime()`                                                                                                                                  |
| `getLogs()`                                            | 1.7.0  | `getLogs()` returns `null`                                                                                                                            |
| `resolveHostPath()`                                    | 1.7.0  | `resolveMount()` throws `unsupported-manager`                                                                                                         |
| `recreate()`                                           | 1.12.0 | self-heal skipped; updates use pull → remove → ensureRunning                                                                                          |
| `ContainerConfig.healthcheck`                          | 1.14.0 | ignored by older versions                                                                                                                             |
| `ContainerConfig.ulimits`                              | 1.17.0 | ignored by older versions                                                                                                                             |
| `ContainerConfig.devices` / `ContainerConfig.groupAdd` | 1.24.0 | ignored by older versions                                                                                                                             |
| `getStateDetail()`                                     | 1.31.0 | falls back to `getState()`; extra fields undefined                                                                                                    |
| `internet.isRestricted()`                              | 1.38.0 | `updateImageAfterPluginUpdate` cannot tell whether signalk-internet reports a free link, returns `link-restricted` and checks again at the next start |

At **runtime** it works with signalk-container ≥ 1.6.0 — newer manager features
(`recreate`, `getLogs`, …) are feature-detected with graceful fallbacks. Its
**type contract** is validated against **signalk-container ≥ 1.38.0** (1.23.0
first published the `signalk-container/types` entrypoint; 1.23.1 added the
update-service types; 1.23.2 completed their option types; 1.38.0 added the
`internet` types); this is a dev-only check and imposes no dependency on your
plugin.
