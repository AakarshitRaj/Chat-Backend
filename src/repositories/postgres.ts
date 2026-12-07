import type { Pool, PoolClient } from 'pg';
import type { Chat, ChatType, MemberRole, User } from '../domain/types';
import { EmailTakenError, type ChatRepository, type UserRepository } from './interfaces';



interface UserRow {
  id: string;
  name: string;
  email: string;
  created_at: Date;
}
const toUser = (r: UserRow): User => ({ id: r.id, name: r.name, email: r.email, createdAt: r.created_at.toISOString() });

export class PgUserRepository implements UserRepository {
  constructor(private readonly pool: Pool) {}

  async create(name: string, email: string): Promise<User> {
    try {
      const { rows } = await this.pool.query<UserRow>(
        'INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id, name, email, created_at',
        [name, email],
      );
      return toUser(rows[0]!);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new EmailTakenError();
      throw err;
    }
  }

  async findById(id: string): Promise<User | null> {
    const { rows } = await this.pool.query<UserRow>('SELECT id, name, email, created_at FROM users WHERE id = $1', [id]);
    return rows[0] ? toUser(rows[0]) : null;
  }

  async findManyByIds(ids: string[]): Promise<User[]> {
    const { rows } = await this.pool.query<UserRow>(
      'SELECT id, name, email, created_at FROM users WHERE id = ANY($1::uuid[])',
      [ids],
    );
    return rows.map(toUser);
  }
}



interface ChatRow {
  id: string;
  type: ChatType;
  name: string | null;
  created_by: string | null;
  created_at: Date;
  member_ids: string[];
  admin_ids: string[];
}

const toChat = (r: ChatRow): Chat => ({
  id: r.id,
  type: r.type,
  name: r.name,
  createdBy: r.created_by,
  createdAt: r.created_at.toISOString(),
  memberIds: r.member_ids,
  adminIds: r.admin_ids,
});


const CHAT_SELECT = `
  SELECT c.id, c.type, c.name, c.created_by, c.created_at,
         COALESCE(array_agg(m.user_id::text ORDER BY m.joined_at, m.user_id), '{}'::text[]) AS member_ids,
         COALESCE(array_agg(m.user_id::text) FILTER (WHERE m.role = 'admin'), '{}'::text[])  AS admin_ids
    FROM chats c
    JOIN chat_members m ON m.chat_id = c.id`;

export const directKey = (a: string, b: string): string => (a < b ? `${a}:${b}` : `${b}:${a}`);

export class PgChatRepository implements ChatRepository {
  constructor(private readonly pool: Pool) {}

  private async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async findOrCreateDirect(userA: string, userB: string): Promise<{ chat: Chat; created: boolean }> {
    const key = directKey(userA, userB);

    const createdId = await this.tx(async (c) => {

      const ins = await c.query<{ id: string }>(
        `INSERT INTO chats (type, direct_key, created_by) VALUES ('direct', $1, $2)
         ON CONFLICT (direct_key) DO NOTHING RETURNING id`,
        [key, userA],
      );
      const row = ins.rows[0];
      if (!row) return null;
      await c.query('INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2), ($1, $3)', [row.id, userA, userB]);
      return row.id;
    });

    const id =
      createdId ?? (await this.pool.query<{ id: string }>('SELECT id FROM chats WHERE direct_key = $1', [key])).rows[0]!.id;
    const chat = (await this.findById(id))!;
    return { chat, created: createdId !== null };
  }

  async createGroup(name: string, createdBy: string, memberIds: string[]): Promise<Chat> {
    const id = await this.tx(async (c) => {
      const ins = await c.query<{ id: string }>(
        `INSERT INTO chats (type, name, created_by) VALUES ('group', $1, $2) RETURNING id`,
        [name, createdBy],
      );
      const chatId = ins.rows[0]!.id;
      await c.query(
        `INSERT INTO chat_members (chat_id, user_id, role)
         SELECT $1::uuid, u, CASE WHEN u = $2::uuid THEN 'admin' ELSE 'member' END
           FROM unnest($3::uuid[]) AS u`,
        [chatId, createdBy, memberIds],
      );
      return chatId;
    });
    return (await this.findById(id))!;
  }

  async findById(chatId: string): Promise<Chat | null> {
    const { rows } = await this.pool.query<ChatRow>(`${CHAT_SELECT} WHERE c.id = $1 GROUP BY c.id`, [chatId]);
    return rows[0] ? toChat(rows[0]) : null;
  }

  async listByUser(userId: string): Promise<Chat[]> {
    const { rows } = await this.pool.query<ChatRow>(
      `${CHAT_SELECT}
        WHERE c.id IN (SELECT chat_id FROM chat_members WHERE user_id = $1)
        GROUP BY c.id
        ORDER BY c.created_at DESC`,
      [userId],
    );
    return rows.map(toChat);
  }

  async getMemberRole(chatId: string, userId: string): Promise<MemberRole | null> {
    const { rows } = await this.pool.query<{ role: MemberRole }>(
      'SELECT role FROM chat_members WHERE chat_id = $1 AND user_id = $2',
      [chatId, userId],
    );
    return rows[0]?.role ?? null;
  }

  async addMember(chatId: string, userId: string): Promise<void> {
    await this.pool.query(
      'INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [chatId, userId],
    );
  }

  async removeMember(chatId: string, userId: string): Promise<void> {
    await this.pool.query('DELETE FROM chat_members WHERE chat_id = $1 AND user_id = $2', [chatId, userId]);
  }
}
