/** In-memory implementations of the repository ports so the full HTTP + service stack runs without infra. */
import { randomUUID } from 'node:crypto';
import type { Chat, LastSeen, MemberRole, Message, User } from '../src/domain/types';
import { EmailTakenError, type ChatRepository, type MessageRepository, type UserRepository } from '../src/repositories/interfaces';
import { directKey } from '../src/repositories/postgres';

export class FakeUsers implements UserRepository {
  users = new Map<string, User>();
  async create(name: string, email: string) {
    if ([...this.users.values()].some((u) => u.email.toLowerCase() === email.toLowerCase())) throw new EmailTakenError();
    const u: User = { id: randomUUID(), name, email, createdAt: new Date().toISOString() };
    this.users.set(u.id, u);
    return u;
  }
  async findById(id: string) {
    return this.users.get(id) ?? null;
  }
  async findManyByIds(ids: string[]) {
    return ids.flatMap((i) => (this.users.has(i) ? [this.users.get(i)!] : []));
  }
}

export class FakeChats implements ChatRepository {
  chats = new Map<string, Chat>();
  roles = new Map<string, Map<string, MemberRole>>();
  private snapshot(id: string): Chat | null {
    const c = this.chats.get(id);
    if (!c) return null;
    const m = this.roles.get(id)!;
    return { ...c, memberIds: [...m.keys()], adminIds: [...m].filter(([, r]) => r === 'admin').map(([u]) => u) };
  }
  async findOrCreateDirect(a: string, b: string) {
    const key = directKey(a, b);
    const existing = [...this.chats.values()].find((c) => (c as Chat & { key?: string }).key === key);
    if (existing) return { chat: this.snapshot(existing.id)!, created: false };
    const id = randomUUID();
    this.chats.set(id, { id, type: 'direct', name: null, createdBy: a, createdAt: new Date().toISOString(), memberIds: [], adminIds: [], key } as Chat);
    this.roles.set(id, new Map([[a, 'member'], [b, 'member']]));
    return { chat: this.snapshot(id)!, created: true };
  }
  async createGroup(name: string, createdBy: string, memberIds: string[]) {
    const id = randomUUID();
    this.chats.set(id, { id, type: 'group', name, createdBy, createdAt: new Date().toISOString(), memberIds: [], adminIds: [] });
    this.roles.set(id, new Map(memberIds.map((u) => [u, u === createdBy ? 'admin' : 'member'] as const)));
    return this.snapshot(id)!;
  }
  async findById(id: string) {
    const c = this.snapshot(id);
    return c && c.memberIds.length > 0 ? c : null;
  }
  async listByUser(userId: string) {
    return [...this.chats.keys()].filter((id) => this.roles.get(id)!.has(userId)).map((id) => this.snapshot(id)!);
  }
  async getMemberRole(chatId: string, userId: string) {
    return this.roles.get(chatId)?.get(userId) ?? null;
  }
  async addMember(chatId: string, userId: string) {
    const m = this.roles.get(chatId)!;
    if (!m.has(userId)) m.set(userId, 'member');
  }
  async removeMember(chatId: string, userId: string) {
    this.roles.get(chatId)?.delete(userId);
  }
}

export class FakeMessages implements MessageRepository {
  private byChat = new Map<string, Message[]>();
  private seen = new Map<string, LastSeen & { at: number }>();
  private clock = 1_700_000_000_000;

  private all(chatId: string) {
    if (!this.byChat.has(chatId)) this.byChat.set(chatId, []);
    return this.byChat.get(chatId)!;
  }
  async create(chatId: string, senderId: string, text: string) {
    const m: Message = {
      id: randomUUID().replace(/-/g, '').slice(0, 20),
      chatId, senderId, text,
      createdAt: new Date((this.clock += 1000)).toISOString(),
      editedAt: null, deleted: false, readBy: {},
    };
    this.all(chatId).push(m);
    return structuredClone(m);
  }
  async list(chatId: string, limit: number, beforeId?: string) {
    let arr = this.all(chatId);
    if (beforeId) {
      const i = arr.findIndex((m) => m.id === beforeId);
      if (i < 0) return null;
      arr = arr.slice(0, i);
    }
    return structuredClone(arr.slice(-limit));
  }
  async get(chatId: string, id: string) {
    const m = this.all(chatId).find((x) => x.id === id);
    return m ? structuredClone(m) : null;
  }
  async markRead(chatId: string, id: string, userId: string) {
    const m = this.all(chatId).find((x) => x.id === id);
    if (!m) return null;
    m.readBy[userId] ??= new Date((this.clock += 1000)).toISOString();
    return structuredClone(m);
  }
  async setLastSeen(chatId: string, userId: string, id: string) {
    const m = this.all(chatId).find((x) => x.id === id);
    if (!m) return null;
    const at = Date.parse(m.createdAt);
    const key = `${chatId}:${userId}`;
    const cur = this.seen.get(key);
    if (cur && cur.at >= at) return { userId, messageId: cur.messageId, updatedAt: cur.updatedAt };
    const next = { userId, messageId: id, updatedAt: new Date().toISOString(), at };
    this.seen.set(key, next);
    return { userId, messageId: id, updatedAt: next.updatedAt };
  }
  async listLastSeen(chatId: string) {
    return [...this.seen].filter(([k]) => k.startsWith(chatId)).map(([, v]) => ({ userId: v.userId, messageId: v.messageId, updatedAt: v.updatedAt }));
  }
  async edit(chatId: string, id: string, text: string) {
    const m = this.all(chatId).find((x) => x.id === id);
    if (!m) return null;
    m.text = text;
    m.editedAt = new Date().toISOString();
    return structuredClone(m);
  }
  async softDelete(chatId: string, id: string) {
    const m = this.all(chatId).find((x) => x.id === id);
    if (!m) return null;
    m.deleted = true;
    m.text = '';
    return structuredClone(m);
  }
}
