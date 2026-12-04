# Serving the app over HTTPS

Once Signal K runs with SSL, it sends a `Strict-Transport-Security` header.
Browsers apply it to every port of the host, so after opening the Signal K admin
UI they rewrite `http://<host>:<port>` to `https://` for your container's web UI
too. An app that speaks plain http then no longer opens by hostname, and a page
of it embedded in a webapp served over https is blocked as mixed content.

If the app can serve TLS itself, `signalk-container-helper/tls` lets it use the
certificate Signal K serves. That is the one Signal K generated when SSL was
turned on, or one [signalk-ssl](https://github.com/dirkwa/signalk-ssl) issued,
so a device that trusts Signal K trusts your app too.

| Export                               | Purpose                                                                                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stageSignalkCertificate(app, dir?)` | Copy Signal K's certificate (with the certificates in `ssl-chain.pem`) and key to `dir`, default `<dataDir>/tls`; `null` when Signal K has none    |
| `removeStagedCertificate(dir)`       | Remove the copy, for when the operator turns HTTPS off                                                                                             |
| `stagedCertificateDigest(dir)`       | Digest of the staged files, `""` when there are none — for a recreate hash                                                                         |
| `fetchUnverified(url, init?)`        | `GET` for the container's own address: `http:` through `fetch`, `https:` without verifying the certificate, following redirects on the same origin |
| `CERTIFICATE_FILE`, `KEY_FILE`       | The file names inside `dir`                                                                                                                        |

The entry point is Node only and imports Node builtins, which the main entry
keeps to a short list. That is why `ManagedContainer` takes `fetchUnverified` as
its `fetchImpl` rather than importing it.

## Example

```ts
import { join } from "node:path";
import {
  ManagedContainer,
  resolveMount,
  startSafely,
  waitForContainerManager,
  type ContainerConfig,
} from "signalk-container-helper";
import {
  CERTIFICATE_FILE,
  KEY_FILE,
  fetchUnverified,
  removeStagedCertificate,
  stageSignalkCertificate,
  type StagedCertificate,
} from "signalk-container-helper/tls";

let container: ManagedContainer | null = null;
let certificate: StagedCertificate | null = null;
let containerConfig: (tag: string) => ContainerConfig;

start(config) {
  startSafely(app, async () => {
    const tlsDir = join(app.getDataDirPath(), "tls");
    certificate = config.https ? stageSignalkCertificate(app, tlsDir) : null;
    if (!certificate) removeStagedCertificate(tlsDir);

    const { manager } = await waitForContainerManager();
    if (!manager) throw new Error("signalk-container is not installed");
    const tls = certificate
      ? await resolveMount(manager, { containerPath: "/tls", hostPath: certificate.dir })
      : null;

    containerConfig = (tag) => ({
      image: "ghcr.io/example/myservice",
      tag,
      signalkAccessiblePorts: [8080],
      volumes: tls ? { "/tls": tls.source } : {},
      env: tls
        ? {
            TLS_CERT: `${tls.containerPath}/${CERTIFICATE_FILE}`,
            TLS_KEY: `${tls.containerPath}/${KEY_FILE}`,
          }
        : {},
    });
    container ??= new ManagedContainer({
      app,
      pluginId: "signalk-myservice",
      name: "myservice",
      image: "ghcr.io/example/myservice",
      buildConfig: (tag) => containerConfig(tag),
      readiness: { port: 8080, path: "/health", tls: () => certificate !== null },
      fetchImpl: fetchUnverified,
    });
    await container.start(config.imageTag);

    if (config.https && !certificate) {
      app.setPluginError(
        "HTTPS is on, but Signal K has no certificate: turn on SSL under Server → Settings, or issue one with signalk-ssl",
      );
    }
  });
}
```

`readiness.tls` makes the readiness poll and `container.address` use `https://`.
A function is read on every start and update, so one `ManagedContainer` follows
the operator's setting. Use `fetchUnverified` for the plugin's own calls to the
app as well.

## What to know

- **Stage on every start.** A renewed certificate takes effect when Signal K
  restarts, and that restarts your plugin too. Most apps read their certificate
  only at startup, and signalk-container's drift detection compares mount paths,
  not file contents. So recreate the container when `certificate.digest` changes,
  for example by keeping it in the hash you already compare.
- **Never mount Signal K's own files.** Signal K refuses to start unless
  `ssl-key.pem` is `0600`, so a container process running as another user cannot
  read them. Never `chown` them or mount them with `:U` either, or Signal K loses
  its key.
- **The copy is `0640`.** That reaches every process signalk-container's default
  uid mapping produces. Rootless Podman puts the host user and group at uid and
  gid 0, or at the `user` you declared. Docker and rootful Podman run the process
  as the host user, who owns the copy. If you declare a `user` on Docker or
  rootful Podman, the process runs as that uid, does not own the copy, and cannot
  read it.
- **Verification is off only for your own container.** The certificate names the
  boat's hostnames, not `127.0.0.1` or the container address the plugin uses.
  Browsers still verify it against the hostname they opened.
