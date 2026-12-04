import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CERTIFICATE_FILE,
  fetchUnverified,
  KEY_FILE,
  removeStagedCertificate,
  stageSignalkCertificate,
  stagedCertificateDigest,
} from "../src/tls.js";

const LEAF = "-----BEGIN CERTIFICATE-----\nTEVBRg==\n-----END CERTIFICATE-----";
const CA = "-----BEGIN CERTIFICATE-----\nQ0E=\n-----END CERTIFICATE-----";
const KEY = "-----BEGIN PRIVATE KEY-----\nS0VZ\n-----END PRIVATE KEY-----\n";

// A throwaway self-signed certificate for boat.local, valid until 2126; it secures nothing.
const SELF_SIGNED_CERT = [
  "-----BEGIN CERTIFICATE-----",
  "MIIBlzCCAT6gAwIBAgIUIXY5FFG8gtOrBh0t94fS/wRLH+cwCgYIKoZIzj0EAwIw",
  "FTETMBEGA1UEAwwKYm9hdC5sb2NhbDAgFw0yNjEyMDQwNDA5MDRaGA8yMTI2MTEx",
  "MDA0MDkwNFowFTETMBEGA1UEAwwKYm9hdC5sb2NhbDBZMBMGByqGSM49AgEGCCqG",
  "SM49AwEHA0IABHB6q9duXZxAOXFIfn5nuggfAKyImcxYEliITZagur/POLCFMctt",
  "EuKpNZOE77rOJmkBfyEbhnQeEaRz0x7nJTqjajBoMB0GA1UdDgQWBBSwzW34WNCJ",
  "XwCju9E8O0kDCR+tPjAfBgNVHSMEGDAWgBSwzW34WNCJXwCju9E8O0kDCR+tPjAP",
  "BgNVHRMBAf8EBTADAQH/MBUGA1UdEQQOMAyCCmJvYXQubG9jYWwwCgYIKoZIzj0E",
  "AwIDRwAwRAIgNxmMU0LqH1HlLtAzIcs3Z4FS9oXT5Opq1Kbbn2nm7N4CIGVFZVnv",
  "O5Wc0ZtBWR8vTnGwmg1gBohSm47jZP/X76By",
  "-----END CERTIFICATE-----",
].join("\n");
const SELF_SIGNED_KEY = [
  "-----BEGIN PRIVATE KEY-----",
  "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgubJGz29o7nBim2q1",
  "3176QEq8XQigxHYtcpocosGW/l2hRANCAARweqvXbl2cQDlxSH5+Z7oIHwCsiJnM",
  "WBJYiE2WoLq/zziwhTHLbRLiqTWThO+6ziZpAX8hG4Z0HhGkc9Me5yU6",
  "-----END PRIVATE KEY-----",
].join("\n");

const posixModes = process.platform !== "win32";

describe("stageSignalkCertificate", () => {
  let root: string;
  let configPath: string;
  let dataDir: string;
  let dir: string;
  const app = () => ({ getDataDirPath: () => dataDir, config: { configPath } });
  const staged = (file: string) => readFileSync(join(dir, file), "utf8");
  const mode = (path: string) => statSync(path).mode & 0o777;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "helper-tls-"));
    configPath = join(root, "signalk");
    dataDir = join(configPath, "plugin-config-data", "my-plugin");
    dir = join(dataDir, "tls");
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(configPath, "ssl-cert.pem"), `${LEAF}\n`, {
      mode: 0o600,
    });
    writeFileSync(join(configPath, "ssl-key.pem"), KEY, { mode: 0o600 });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("copies the certificate with its chain and the key to <dataDir>/tls", () => {
    writeFileSync(join(configPath, "ssl-chain.pem"), `${LEAF}\n${CA}\n`);

    const result = stageSignalkCertificate(app());

    expect(result?.dir).toBe(dir);
    expect(staged(CERTIFICATE_FILE)).toBe(`${LEAF}\n${CA}\n`);
    expect(staged(KEY_FILE)).toBe(KEY);
    expect(result?.digest).toBe(stagedCertificateDigest(dir));
  });

  it("finds the config directory above the data directory without app.config", () => {
    const result = stageSignalkCertificate({ getDataDirPath: () => dataDir });

    expect(result?.dir).toBe(dir);
    expect(staged(KEY_FILE)).toBe(KEY);
  });

  it("stages into the directory it is given", () => {
    const elsewhere = join(root, "elsewhere");

    expect(stageSignalkCertificate(app(), elsewhere)?.dir).toBe(elsewhere);
    expect(existsSync(join(elsewhere, CERTIFICATE_FILE))).toBe(true);
  });

  it.runIf(posixModes)(
    "makes the copy group-readable, not world-readable",
    () => {
      stageSignalkCertificate(app());

      expect(mode(join(dir, CERTIFICATE_FILE))).toBe(0o640);
      expect(mode(join(dir, KEY_FILE))).toBe(0o640);
      expect(mode(dir)).toBe(0o750);
    },
  );

  it.runIf(posixModes)("keeps those modes under a strict umask", () => {
    const previous = process.umask(0o077);
    try {
      stageSignalkCertificate(app());
    } finally {
      process.umask(previous);
    }

    expect(mode(join(dir, KEY_FILE))).toBe(0o640);
    expect(mode(dir)).toBe(0o750);
  });

  it("follows a renewed certificate", () => {
    const before = stageSignalkCertificate(app())?.digest;
    writeFileSync(join(configPath, "ssl-cert.pem"), `${CA}\n`, { mode: 0o600 });

    const after = stageSignalkCertificate(app())?.digest;

    expect(staged(CERTIFICATE_FILE)).toBe(`${CA}\n`);
    expect(after).not.toBe(before);
  });

  it("removes an earlier copy when Signal K has no certificate", () => {
    stageSignalkCertificate(app());
    rmSync(join(configPath, "ssl-key.pem"));

    expect(stageSignalkCertificate(app())).toBeNull();
    expect(existsSync(dir)).toBe(false);
    expect(stagedCertificateDigest(dir)).toBe("");
  });

  it("removes a staged copy on request", () => {
    stageSignalkCertificate(app());

    removeStagedCertificate(dir);
    removeStagedCertificate(dir);

    expect(existsSync(dir)).toBe(false);
  });
});

describe("fetchUnverified", () => {
  const servers: { close(): void; closeAllConnections(): void }[] = [];

  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      server.close();
    }
  });

  async function listen(
    server: Server | ReturnType<typeof createHttpServer>,
    scheme: string,
  ) {
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    return `${scheme}://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  }

  const answer = (
    url: string | undefined,
    res: import("node:http").ServerResponse,
  ) => {
    if (url === "/moved") {
      res.writeHead(302, { location: "/health" }).end();
      return;
    }
    if (url === "/away") {
      res
        .writeHead(302, { location: "https://elsewhere.invalid/health" })
        .end();
      return;
    }
    if (url === "/created") {
      res.writeHead(201, { location: "/health" }).end();
      return;
    }
    if (url === "/loop") {
      res.writeHead(307, { location: "/loop" }).end();
      return;
    }
    if (url === "/slow") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("first part");
      return;
    }
    if (url === "/empty") {
      res.writeHead(204).end();
      return;
    }
    res
      .writeHead(200, { "content-type": "application/json" })
      .end('{"ready":true}');
  };

  it("reads an app whose certificate names other hosts", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    await expect(fetch(`${base}/health`)).rejects.toThrow();
    const res = await fetchUnverified(`${base}/health`);

    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ ready: true });
  });

  it("keeps the response headers", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    const res = await fetchUnverified(`${base}/health`);

    expect(res.headers.get("content-type")).toBe("application/json");
  });

  it("follows a redirect on the same origin", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    const res = await fetchUnverified(`${base}/moved`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ready: true });
  });

  it("does not follow a redirect to another origin", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    const res = await fetchUnverified(`${base}/away`);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      "https://elsewhere.invalid/health",
    );
  });

  it("follows only redirect statuses", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    expect((await fetchUnverified(`${base}/created`)).status).toBe(201);
  });

  it("stops following a redirect loop", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    expect((await fetchUnverified(`${base}/loop`)).status).toBe(307);
  });

  it("answers once the headers arrive, while the body still streams", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    const res = await fetchUnverified(`${base}/slow`, {
      signal: AbortSignal.timeout(2_000),
    });

    expect(res.ok).toBe(true);
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(
      "first part",
    );
    await reader.cancel();
  });

  it("answers a status without a body", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    expect((await fetchUnverified(`${base}/empty`)).status).toBe(204);
  });

  it("reads plain http too, for an app whose TLS is off", async () => {
    const base = await listen(
      createHttpServer((req, res) => answer(req.url, res)),
      "http",
    );

    expect(await (await fetchUnverified(`${base}/health`)).json()).toEqual({
      ready: true,
    });
  });

  it("stops when the signal aborts", async () => {
    const base = await listen(
      createServer(
        { cert: SELF_SIGNED_CERT, key: SELF_SIGNED_KEY },
        (req, res) => answer(req.url, res),
      ),
      "https",
    );

    await expect(
      fetchUnverified(`${base}/health`, { signal: AbortSignal.abort() }),
    ).rejects.toThrow();
  });
});
