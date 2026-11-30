import { issuer } from "@openauthjs/openauth";
import { CloudflareStorage } from "@openauthjs/openauth/storage/cloudflare";
import { PasswordProvider } from "@openauthjs/openauth/provider/password";
import { PasswordUI } from "@openauthjs/openauth/ui/password";
import { createSubjects } from "@openauthjs/openauth/subject";
import { object, string } from "valibot";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { ArtificialIntelligenceHandler } from "./auth/ai";

const subjects = createSubjects({
  user: object({
    id: string(),
    email: string(),
  }),
});

const app = new Hono<{ Bindings: Env }>();

app.use("*", cors({
  origin: "*",
  allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowHeaders: ["Content-Type", "Authorization", "X-User-Id", "X-Session-Id", "X-Chat-Id"],
}));

async function getUserId(c: any): Promise<string | null> {
  const sessionId = c.req.header("X-Session-Id");
  if (sessionId) {
    const session = await getSession(c.env, sessionId);
    if (session) return session.user_id;
  }
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.replace("Bearer ", "");
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    return payload.properties?.id || payload.sub || null;
  } catch {
    return null;
  }
}

app.get("/settings", async (c) => {
  const userId = await getUserId(c);
  if (!userId) return c.json({ success: false, error: "Unauthorized" }, 401);
  const user = await c.env.USER_DB.prepare(
    `SELECT * FROM user WHERE id = ?`
  ).bind(userId).first();
  if (!user) return c.json({ success: false, error: "User not found" }, 404);
  return c.json({ success: true, user });
});

app.post("/settings", async (c) => {
  const userId = await getUserId(c);
  if (!userId) return c.json({ success: false, error: "Unauthorized" }, 401);
  try {
    const { username, yourname, date_of_birth, avatar, header, headline, about, socials, location } = await c.req.json();
    if (!username || !yourname || !date_of_birth) {
      return c.json({ success: false, error: "Username, yourname, and date_of_birth are required" }, 400);
    }
    const usernameRegex = /^[A-Za-z0-9_]{1,14}$/;
    if (!usernameRegex.test(username)) {
      return c.json({ success: false, error: "Username must be 1-14 characters, only A-Z, 0-9, and underscore" }, 400);
    }
    const currentUser = await c.env.USER_DB.prepare(
      `SELECT username FROM user WHERE id = ?`
    ).bind(userId).first<{ username: string | null }>();
    const isUsernameChanged = currentUser && currentUser.username !== username;
    await c.env.USER_DB.prepare(
      `UPDATE user SET username = ?, yourname = ?, date_of_birth = ?, avatar = ?, header = ?, headline = ?, about = ?, socials = ?, location = ?, username_updated_at = CASE WHEN ? = 1 THEN unixepoch() ELSE username_updated_at END WHERE id = ?`
    ).bind(
      username, yourname, date_of_birth,
      avatar || null, header || null, headline || null, about || null, socials || null, location || null,
      isUsernameChanged ? 1 : 0,
      userId
    ).run();
    return c.json({ success: true });
  } catch (error) {
    console.error("Settings update error:", error);
    return c.json({ success: false, error: "Failed to update settings" }, 500);
  }
});

// SAMA PERSIS KAYAK index.global - SSE, lempar raw, jangan di-parse
app.all("/ai/*", async (c) => {
  const aiHandler = new ArtificialIntelligenceHandler(c.env);
  return aiHandler.getApp().fetch(c.req.raw);
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization, X-User-Id, X-Session-Id, X-Chat-Id",
        },
      });
    }
    // Route AI + Settings ke app SEBELUM issuer, sama kayak global
    if (url.pathname === "/settings" || url.pathname.startsWith("/ai")) {
      return app.fetch(request, env, ctx);
    }
    if (url.pathname === "/") {
      url.searchParams.set("redirect_uri", url.origin + "/callback");
      url.searchParams.set("client_id", "your-client-id");
      url.searchParams.set("response_type", "code");
      url.pathname = "/authorize";
      return Response.redirect(url.toString());
    } else if (url.pathname === "/callback") {
      return Response.json({
        message: "OAuth flow complete!",
        params: Object.fromEntries(url.searchParams.entries()),
      });
    }
    return issuer({
      storage: CloudflareStorage({ namespace: env.USER_KV }),
      subjects,
      providers: {
        password: PasswordProvider(
          PasswordUI({
            sendCode: async (email, code) => {
              console.log(`Sending code ${code} to ${email}`);
            },
            copy: { input_code: "Code (check Worker logs)" },
          }),
        ),
      },
      theme: {
        title: "Auth",
        primary: "#000000",
        favicon: "https://raw.githubusercontent.com/readtalk/auth/refs/heads/main/public/favicon.ico",
        logo: {
          dark: "https://raw.githubusercontent.com/readtalk/auth/refs/heads/main/public/logo.svg",
          light: "https://raw.githubusercontent.com/readtalk/auth/refs/heads/main/public/logo.svg",
        },
      },
      success: async (ctx, value) => {
        const userId = await getOrCreateUser(env, value.email);
        await createSession(env, userId);
        return ctx.subject("user", {
          id: userId,
          email: value.email,
        });
      },
    }).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

async function getOrCreateUser(env: Env, email: string): Promise<string> {
  const result = await env.USER_DB.prepare(
    `INSERT INTO user (email) VALUES (?) ON CONFLICT (email) DO UPDATE SET email = email RETURNING id;`
  ).bind(email).first<{ id: string }>();
  if (!result) throw new Error(`Unable to process user: ${email}`);
  return result.id;
}

// INI YANG KEMARIN ILANG, BIANG server_error
async function createSession(env: Env, userId: string): Promise<string> {
  const sessionId = crypto.randomUUID();
  await env.USER_KV.put(
    `session:${sessionId}`,
    JSON.stringify({ user_id: userId, created_at: Date.now() }),
    { expirationTtl: 60 * 60 * 24 * 30 }
  );
  return sessionId;
}

async function getSession(env: Env, sessionId: string) {
  const raw = await env.USER_KV.get(`session:${sessionId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { user_id: string; created_at: number };
  } catch {
    return null;
  }
}
