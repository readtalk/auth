export type Conversation = {
  id: string;
  user_id: string;
  title: string;
  created_at: number;
  updated_at: number;
};

export async function getConversation(
  env: Env,
  id: string
): Promise<Conversation | null> {
  const row = await env.USER_DB.prepare(
    `SELECT id, user_id, title, created_at, updated_at FROM conversation WHERE id = ?`
  ).bind(id).first<Conversation>();
  return row ?? null;
}

export async function createConversation(
  env: Env,
  userId: string,
  title = "New Chat"
): Promise<Conversation> {
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  await env.USER_DB.prepare(
    `INSERT INTO conversation (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
  ).bind(id, userId, title, now, now).run();
  return {
    id,
    user_id: userId,
    title,
    created_at: now,
    updated_at: now,
  };
}

export async function listConversations(
  env: Env,
  userId: string
): Promise<Conversation[]> {
  const result = await env.USER_DB.prepare(
    `SELECT id, user_id, title, created_at, updated_at FROM conversation WHERE user_id = ? ORDER BY updated_at DESC`
  ).bind(userId).all<Conversation>();
  return result.results;
}

export async function updateConversationTitle(
  env: Env,
  id: string,
  title: string
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await env.USER_DB.prepare(
    `UPDATE conversation SET title = ?, updated_at = ? WHERE id = ?`
  ).bind(title, now, id).run();
}

export async function touchConversation(
  env: Env,
  id: string
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await env.USER_DB.prepare(
    `UPDATE conversation SET updated_at = ? WHERE id = ?`
  ).bind(now, id).run();
}

export async function deleteConversation(
  env: Env,
  id: string
): Promise<void> {
  await env.USER_DB.prepare(
    `DELETE FROM conversation WHERE id = ?`
  ).bind(id).run();
}

export async function deleteUserConversations(
  env: Env,
  userId: string
): Promise<void> {
  await env.USER_DB.prepare(
    `DELETE FROM conversation WHERE user_id = ?`
  ).bind(userId).run();
}
