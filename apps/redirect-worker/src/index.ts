interface Env {
  LINKS: D1Database;
  API_SECRET: string;
  RATE_LIMIT_SECRET: string;
}

type LinkRow = {
  code: string;
  target: string;
  scans: number;
  created_at: string;
};

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });

async function readJson<T>(request: Request, maximumBytes: number): Promise<T | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

async function digest(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)),
  );
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function validTarget(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function newSecret(bytes: number): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function authorize(request: Request, env: Env, code: string) {
  const supplied = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!supplied || supplied.length > 256) return false;
  const suppliedHash = await digest(env.API_SECRET, supplied);
  const row = await env.LINKS.prepare(
    "SELECT edit_hash FROM links WHERE code = ?1",
  )
    .bind(code)
    .first<{ edit_hash: string }>();
  if (!row) return false;
  // Compare fixed-size hashes without an early-exit string comparison.
  const a = new TextEncoder().encode(suppliedHash);
  const b = new TextEncoder().encode(row.edit_hash);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function createLink(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ target?: unknown; code?: unknown }>(request, 4096);
  if (!body) return json({ error: "JSON gövdesi okunamadı veya istek çok büyük." }, 400);
  if (!validTarget(body.target)) return json({ error: "Geçerli bir http/https hedefi girin." }, 400);
  if (body.code !== undefined &&
    (typeof body.code !== "string" || !/^[A-Za-z0-9_-]{8,24}$/.test(body.code))) {
    return json({ error: "QR adresi geçersiz." }, 400);
  }

  // Anonymous installs are limited to 10 new links per IP per day. Only a keyed
  // digest is stored, so the service never retains the raw client IP address.
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) return json({ error: "İstek kaynağı doğrulanamadı." }, 400);
  const day = new Date().toISOString().slice(0, 10);
  const ipHash = await digest(env.RATE_LIMIT_SECRET, `${day}:${ip}`);
  const quota = await env.LINKS.prepare(
    `INSERT INTO creation_limits (ip_hash, day, created)
     VALUES (?1, ?2, 1)
     ON CONFLICT(ip_hash, day) DO UPDATE SET created = created + 1
     WHERE created < 10
     RETURNING created`,
  )
    .bind(ipHash, day)
    .first<{ created: number }>();
  if (!quota) return json({ error: "Bugün yeni QR oluşturma sınırına ulaşıldı." }, 429);

  const code = body.code ?? newSecret(9);
  const editToken = newSecret(32);
  const editHash = await digest(env.API_SECRET, editToken);
  const createdAt = new Date().toISOString();
  const created = await env.LINKS.prepare(
    "INSERT OR IGNORE INTO links (code, target, edit_hash, scans, created_at) VALUES (?1, ?2, ?3, 0, ?4)",
  )
    .bind(code, body.target, editHash, createdAt)
    .run();
  if (!created.meta.changes) return json({ error: "Bu QR adresi kullanılıyor; yeni bir ad deneyin." }, 409);
  return json({ code, payload: `${new URL(request.url).origin}/${code}`, editToken, scans: 0, createdAt }, 201);
}

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") return json({ status: "ok" });
    if (url.pathname === "/api/links" && request.method === "POST") return createLink(request, env);

    const redirectMatch = url.pathname.match(/^\/(?:r\/)?([A-Za-z0-9_-]{8,24})\/?$/);
    if (redirectMatch && (request.method === "GET" || request.method === "HEAD")) {
      const code = redirectMatch[1];
      const result = await env.LINKS.prepare(
        "SELECT target FROM links WHERE code = ?1",
      )
        .bind(code)
        .first<{ target: string }>();
      if (!result) return new Response("QR bağlantısı bulunamadı.", { status: 404 });
      // A failed analytics write must never prevent a printed QR from redirecting.
      context.waitUntil(
        env.LINKS.prepare("UPDATE links SET scans = scans + 1 WHERE code = ?1")
          .bind(code)
          .run()
          .catch((error: unknown) => console.error("Scan counter update failed", error)),
      );
      return new Response(null, {
        status: 302,
        headers: {
          Location: result.target,
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    const apiMatch = url.pathname.match(/^\/api\/links\/([A-Za-z0-9_-]{8,24})(?:\/(analytics))?$/);
    if (!apiMatch || !["GET", "PUT", "DELETE"].includes(request.method)) {
      return new Response("Not found", { status: 404 });
    }
    const [, code, analytics] = apiMatch;
    if (!(await authorize(request, env, code))) return json({ error: "QR yönetim anahtarı geçersiz." }, 403);

    if (request.method === "GET" && analytics === "analytics") {
      const row = await env.LINKS.prepare(
        "SELECT scans, created_at FROM links WHERE code = ?1",
      )
        .bind(code)
        .first<Pick<LinkRow, "scans" | "created_at">>();
      return row ? json({ scans: row.scans, createdAt: row.created_at }) : json({ error: "QR bulunamadı." }, 404);
    }
    if (request.method === "PUT" && !analytics) {
      const body = await readJson<{ target?: unknown }>(request, 4096);
      if (!body) return json({ error: "JSON gövdesi okunamadı veya istek çok büyük." }, 400);
      if (!validTarget(body.target)) return json({ error: "Geçerli bir http/https hedefi girin." }, 400);
      const result = await env.LINKS.prepare("UPDATE links SET target = ?1 WHERE code = ?2")
        .bind(body.target, code)
        .run();
      return result.meta.changes ? new Response(null, { status: 204 }) : json({ error: "QR bulunamadı." }, 404);
    }
    if (request.method === "DELETE" && !analytics) {
      const result = await env.LINKS.prepare("DELETE FROM links WHERE code = ?1")
        .bind(code)
        .run();
      return result.meta.changes ? new Response(null, { status: 204 }) : json({ error: "QR bulunamadı." }, 404);
    }
    return new Response("Not found", { status: 404 });
  },
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await env.LINKS.prepare(
      "DELETE FROM creation_limits WHERE day < date('now', '-7 days')",
    ).run();
  },
};
