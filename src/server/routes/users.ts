import type { Context, Hono } from "hono";
import { InviteCodeSchema, RoleSchema, type InviteCode, type Role, type User } from "../../shared/schema.js";
import { createSessionToken, hashPassword, TokenBucketLimiter, verifyPassword } from "../engine/security.js";
import type { StorageAdapter } from "../storage/types.js";

export interface UsersDeps {
  storage: StorageAdapter;
  sessionSecret?: string;
  limiter?: TokenBucketLimiter;
  authPassword?: string;
}

const encAuth = new TextEncoder();

/** Constant-time string compare (length + byte compare) for env-password login. */
function safeEqual(a: string, b: string): boolean {
  const ab = encAuth.encode(a);
  const bb = encAuth.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

type Vars = { uid?: string; role?: string };
const roleOf = (c: Context): Role => {
  const r = (c as Context<{ Variables: Vars }>).get("role");
  return r === "admin" || r === "vip" || r === "guest" ? r : "guest";
};
const uidOf = (c: Context): string | undefined => (c as Context<{ Variables: Vars }>).get("uid");
const isExpired = (iso?: string): boolean => !!iso && Date.parse(iso) <= Date.now();
const randHex = (bytes = 32): string =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
const newId = (): string => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : randHex(16));
const publicUser = (u: User): Omit<User, "passwordHash"> => {
  const { passwordHash: _pw, ...rest } = u;
  return rest;
};
const clientIp = (c: Context): string =>
  c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

export function registerUsers(app: Hono, deps: UsersDeps): void {
  const { storage } = deps;
  const secret = deps.sessionSecret ?? "flashtv-dev-secret";
  const limiter = deps.limiter ?? new TokenBucketLimiter();
  const sessionTtlSec = 7 * 24 * 3600;

  const issue = async (c: Context, user: User) => {
    const token = await createSessionToken(secret, {
      uid: user.id,
      role: user.role,
      exp: Math.floor(Date.now() / 1000) + sessionTtlSec,
    });
    c.header("Set-Cookie", `flashtv_session=${token}; Path=/; HttpOnly; SameSite=Lax`);
    return c.json({ token, user: publicUser(user) });
  };
  const adminOnly = (c: Context) => (roleOf(c) === "admin" ? null : c.json({ error: "forbidden" }, 403));

  app.post("/api/auth/register", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const username = String(body?.["username"] ?? "").trim();
    const password = String(body?.["password"] ?? "");
    const inviteCode = String(body?.["inviteCode"] ?? "").trim();
    if (!username || !password || !inviteCode) return c.json({ error: "missing fields" }, 400);
    const invite = await storage.getInvite(inviteCode).catch(() => null);
    if (!invite || invite.disabled || isExpired(invite.expiresAt) || invite.usedCount >= invite.maxUses) {
      return c.json({ error: "invalid invite" }, 400);
    }
    if (await storage.getUserByUsername(username).catch(() => null)) {
      return c.json({ error: "username taken" }, 409);
    }
    const user: User = {
      id: newId(),
      username,
      role: invite.role,
      passwordHash: await hashPassword(password),
      subToken: randHex(32),
      disabled: false,
      createdAt: new Date().toISOString(),
    };
    await storage.upsertUser(user);
    await storage.upsertInvite({ ...invite, usedCount: invite.usedCount + 1 });
    return issue(c, user);
  });
  app.post("/api/auth/login", async (c) => {
    if (!limiter.allow(clientIp(c))) return c.json({ error: "too many attempts" }, 429);
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const username = String(body?.["username"] ?? "").trim();
    const password = String(body?.["password"] ?? "");
    if (deps.authPassword && (username === "admin" || username === "") && password && safeEqual(password, deps.authPassword)) {
      const token = await createSessionToken(secret, {
        uid: "admin",
        role: "admin",
        exp: Math.floor(Date.now() / 1000) + sessionTtlSec,
      });
      c.header("Set-Cookie", `flashtv_session=${token}; Path=/; HttpOnly; SameSite=Lax`);
      return c.json({
        token,
        user: { id: "admin", username: "admin", role: "admin", subToken: "", disabled: false, createdAt: "" },
      });
    }
    if (!username || !password) return c.json({ error: "missing fields" }, 400);
    const user = await storage.getUserByUsername(username).catch(() => null);
    if (!user || !(await verifyPassword(password, user.passwordHash).catch(() => false))) {
      return c.json({ error: "invalid credentials" }, 401);
    }
    if (user.disabled) return c.json({ error: "account disabled" }, 403);
    if (isExpired(user.expiresAt)) return c.json({ error: "account expired" }, 403);
    return issue(c, user);
  });
  app.post("/api/auth/logout", (c) => {
    c.header("Set-Cookie", "flashtv_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    return c.json({ ok: true });
  });
  app.get("/api/auth/me", (c) => {
    const uid = uidOf(c);
    if (!uid) return c.json({ error: "unauthorized" }, 401);
    return c.json({ uid, role: roleOf(c) });
  });
  app.get("/api/admin/users", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const users = await storage.listUsers().catch(() => []);
    return c.json({ users: users.map(publicUser) });
  });
  app.patch("/api/admin/users/:id", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const user = await storage.getUserById(c.req.param("id")).catch(() => null);
    if (!user) return c.json({ error: "not found" }, 404);
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "invalid body" }, 400);
    const next: User = { ...user };
    if ("disabled" in body) {
      if (typeof body["disabled"] !== "boolean") return c.json({ error: "invalid disabled" }, 400);
      next.disabled = body["disabled"];
    }
    if ("role" in body) {
      const parsed = RoleSchema.safeParse(body["role"]);
      if (!parsed.success) return c.json({ error: "invalid role" }, 400);
      next.role = parsed.data;
    }
    if ("expiresAt" in body) {
      const v = body["expiresAt"];
      if (v !== null && v !== "" && typeof v !== "string") return c.json({ error: "invalid expiresAt" }, 400);
      next.expiresAt = typeof v === "string" && v ? v : undefined;
    }
    await storage.upsertUser(next);
    return c.json({ user: publicUser(next) });
  });
  app.delete("/api/admin/users/:id", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const id = c.req.param("id");
    if (!(await storage.getUserById(id).catch(() => null))) return c.json({ error: "not found" }, 404);
    await storage.deleteUser(id);
    return c.json({ ok: true });
  });
  app.get("/api/admin/invites", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    return c.json({ invites: await storage.listInvites().catch(() => []) });
  });
  app.post("/api/admin/invites", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "invalid invite" }, 400);
    const parsed = InviteCodeSchema.safeParse({
      code: String(body["code"] ?? "").trim() || randHex(4).toUpperCase(),
      role: body["role"] ?? "guest",
      maxUses: body["maxUses"] ?? 1,
      usedCount: body["usedCount"] ?? 0,
      expiresAt: body["expiresAt"],
      disabled: body["disabled"] ?? false,
      createdAt: String(body["createdAt"] ?? new Date().toISOString()),
    });
    if (!parsed.success) return c.json({ error: "invalid invite" }, 400);
    const invite: InviteCode = parsed.data;
    await storage.upsertInvite(invite);
    return c.json({ invite });
  });
  app.delete("/api/admin/invites/:code", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    await storage.deleteInvite(c.req.param("code"));
    return c.json({ ok: true });
  });
}
