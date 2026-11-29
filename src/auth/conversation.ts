export type Session = {
  id: string;
  user_id: string;
  created_at: number;
  expires_at: number;
};

export async function getSession(env: Env, id: string): Promise<Session | null> {
  const row = await env.USER_DB.prepare(
    `SELECT id, user_id, created_at, expires_at FROM session WHERE id = ?`
  ).bind(id).first<Session>();
  if (!row) return null;
  if (row.expires_at <= Date.now() / 1000) {
    await deleteSession(env, id);
    return null;
  }
  return row;
}

export async function createSession(env: Env, userId: string, ttlSeconds = 604800): Promise<Session> {
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + ttlSeconds;
  await env.USER_DB.prepare(
    `INSERT INTO session (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`
  ).bind(id, userId, now, expiresAt).run();
  return {
    id,
    user_id: userId,
    created_at: now,
    expires_at: expiresAt,
  };
}

export async function listSessions(env: Env, userId: string): Promise<Session[]> {
  const result = await env.USER_DB.prepare(
    `SELECT id, user_id, created_at, expires_at FROM session WHERE user_id = ? ORDER BY created_at DESC`
  ).bind(userId).all<Session>();
  return result.results;
}

export async function refreshSession(env: Env, id: string, ttlSeconds = 604800): Promise<Session | null> {
  const session = await getSession(env, id);
  if (!session) return null;
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  await env.USER_DB.prepare(
    `UPDATE session SET expires_at = ? WHERE id = ?`
  ).bind(expiresAt, id).run();
  return { ...session, expires_at: expiresAt };
}

export async function deleteSession(env: Env, id: string): Promise<void> {
  await env.USER_DB.prepare(
    `DELETE FROM session WHERE id = ?`
  ).bind(id).run();
}

export async function deleteUserSessions(env: Env, userId: string): Promise<void> {
  await env.USER_DB.prepare(
    `DELETE FROM session WHERE user_id = ?`
  ).bind(userId).run();
}
