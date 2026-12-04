/**
 * Serving a container's app over HTTPS with the certificate Signal K serves.
 *
 * Node only. Its builtins stay out of the main entry, whose list of them is
 * kept short (see AGENTS.md), so `ManagedContainer` takes `fetchUnverified`
 * as `fetchImpl` instead of importing it.
 */
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";

/** File name of the staged certificate chain in the directory. */
export const CERTIFICATE_FILE = "cert.pem";
/** File name of the staged private key in the directory. */
export const KEY_FILE = "key.pem";

// Signal K refuses to start unless its key is 0600, so a container process
// running as another user cannot read the originals. 0640 reaches every
// process signalk-container's default uid mapping produces: rootless Podman
// puts the host user and group at uid/gid 0 (or at the declared `user`), and
// Docker and rootful Podman run the process as the host user.
const FILE_MODE = 0o640;
const DIR_MODE = 0o750;

const PEM_CERTIFICATE =
  /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

function certificates(pem: string): string[] {
  return pem.match(PEM_CERTIFICATE) ?? [];
}

// Signal K serves ssl-cert.pem and sends the certificates in ssl-chain.pem
// along with it (signalk-ssl writes leaf + CA there); most servers take the
// whole chain in one file.
function certificateChain(cert: string, chain: string | undefined): string {
  const blocks = certificates(cert);
  for (const block of certificates(chain ?? "")) {
    if (!blocks.includes(block)) blocks.push(block);
  }
  return `${blocks.join("\n")}\n`;
}

function readOptional(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

function writeIfChanged(file: string, contents: string): void {
  if (readOptional(file) !== contents) {
    const tmp = `${file}.${String(process.pid)}.tmp`;
    writeFileSync(tmp, contents, { mode: FILE_MODE });
    renameSync(tmp, file);
  }
  // writeFileSync's mode is masked by the umask, and an unchanged file keeps
  // whatever mode it had.
  chmodSync(file, FILE_MODE);
}

/** The slice of the plugin `app` object `stageSignalkCertificate` reads. */
export interface CertificateAppLike {
  getDataDirPath(): string;
  /** Signal K's config directory; not part of the typed server API. */
  config?: { configPath?: string };
}

export interface StagedCertificate {
  /** Directory holding `CERTIFICATE_FILE` and `KEY_FILE`; mount it into the container. */
  dir: string;
  /** Changes whenever the certificate or key does. */
  digest: string;
}

/**
 * Copy the certificate Signal K serves (`ssl-cert.pem` plus the certificates
 * in `ssl-chain.pem`, and `ssl-key.pem`, from its config directory) into
 * `dir`, readable by the container process. Signal K generates that
 * certificate when SSL is on, and signalk-ssl issues one there.
 *
 * Returns null, and removes an earlier copy, when Signal K has none.
 * Call it on every start: a renewed certificate takes effect when Signal K
 * restarts, which restarts the plugin too. Most apps read their certificate
 * only at startup, so recreate the container when `digest` changes.
 *
 * Mount `dir` with `resolveMount`, like any directory of your plugin, when
 * Signal K itself may run in a container.
 */
export function stageSignalkCertificate(
  app: CertificateAppLike,
  dir: string = join(app.getDataDirPath(), "tls"),
): StagedCertificate | null {
  // Plugins live at <configPath>/plugin-config-data/<id>.
  const configPath =
    app.config?.configPath ?? resolve(app.getDataDirPath(), "..", "..");
  const cert = readOptional(join(configPath, "ssl-cert.pem"));
  const key = readOptional(join(configPath, "ssl-key.pem"));
  if (
    cert === undefined ||
    key === undefined ||
    certificates(cert).length === 0
  ) {
    removeStagedCertificate(dir);
    return null;
  }
  const chain = readOptional(join(configPath, "ssl-chain.pem"));
  mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  chmodSync(dir, DIR_MODE);
  writeIfChanged(join(dir, KEY_FILE), key);
  writeIfChanged(join(dir, CERTIFICATE_FILE), certificateChain(cert, chain));
  const digest = stagedCertificateDigest(dir);
  return { dir, digest };
}

/** Remove a staged certificate, for when HTTPS is turned off. Never throws on a missing directory. */
export function removeStagedCertificate(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * Digest of the certificate and key staged in `dir`, or `""` when there are
 * none, for a recreate hash that must stay the same for plain-HTTP installs.
 */
export function stagedCertificateDigest(dir: string): string {
  const cert = readOptional(join(dir, CERTIFICATE_FILE));
  const key = readOptional(join(dir, KEY_FILE));
  if (cert === undefined || key === undefined) return "";
  return createHash("sha256")
    .update(cert)
    .update("\0")
    .update(key)
    .digest("hex");
}

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
// The limit `fetch` applies.
const MAX_REDIRECTS = 20;

function getUnverified(
  url: URL,
  signal: AbortSignal | undefined,
): Promise<IncomingMessage> {
  return new Promise((resolveResponse, reject) => {
    const req = request(
      url,
      { method: "GET", rejectUnauthorized: false, signal },
      resolveResponse,
    );
    req.on("error", reject);
    req.end();
  });
}

function toResponse(res: IncomingMessage): Response {
  const status = res.statusCode ?? 502;
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) headers.append(name, item);
    }
  }
  if (NULL_BODY_STATUSES.has(status)) {
    res.resume();
    return new Response(null, { status, headers });
  }
  // Streamed, so a body that is still arriving does not hold the status back.
  return new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
    status,
    headers,
  });
}

/**
 * A `GET` for a managed container's own address: `http:` through `fetch`,
 * `https:` without verifying the certificate. The certificate names the
 * boat's hostnames, not `127.0.0.1` or the container address a plugin calls
 * its container on. Like `fetch`, it follows redirects, but only on the same
 * origin. Pass it as `fetchImpl` to `ManagedContainer` with `readiness.tls`,
 * and use it for the plugin's own calls to the app.
 */
export async function fetchUnverified(
  url: string,
  init: { signal?: AbortSignal } = {},
): Promise<Response> {
  if (!url.startsWith("https:")) {
    return fetch(url, { signal: init.signal ?? null });
  }
  let current = new URL(url);
  for (let hops = 0; ; hops++) {
    const res = await getUnverified(current, init.signal);
    const location = res.headers.location;
    const next =
      location !== undefined && REDIRECT_STATUSES.has(res.statusCode ?? 0)
        ? new URL(location, current)
        : undefined;
    if (
      next === undefined ||
      next.origin !== current.origin ||
      hops === MAX_REDIRECTS
    ) {
      return toResponse(res);
    }
    res.resume();
    current = next;
  }
}
