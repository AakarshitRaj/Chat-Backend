import type { Chat, LastSeen, Message, User } from '../domain/types';
import { badRequest, conflict, forbidden, notFound } from '../http/errors';
import { EmailTakenError, type ChatRepository, type MessageRepository, type UserRepository } from '../repositories/interfaces';

export interface Repos {
  users: UserRepository;
  chats: ChatRepository;
  messages: MessageRepository;
}


export class UserService {
  constructor(private readonly r: Repos) {}

  async create(name: string, email: string): Promise<User> {
    try {
      return await this.r.users.create(name, email);
    } catch (err) {
      if (err instanceof EmailTakenError) throw conflict('Email already registered');
      throw err;
    }
  }

  async get(id: string): Promise<User> {
    const u = await this.r.users.findById(id);
    if (!u) throw notFound('User not found');
    return u;
  }
}


export class ChatService {
  constructor(private readonly r: Repos) {}

  private async assertUsersExist(ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    const found = await this.r.users.findManyByIds(unique);
    if (found.length !== unique.length) throw notFound('One or more users do not exist');
  }

  private async requireChat(chatId: string): Promise<Chat> {
    const chat = await this.r.chats.findById(chatId);
    if (!chat) throw notFound('Chat not found');
    return chat;
  }

  async createOrGetDirect(userAId: string, userBId: string): Promise<{ chat: Chat; created: boolean }> {
    if (userAId === userBId) throw badRequest('Cannot create a chat with yourself');
    await this.assertUsersExist([userAId, userBId]);
    return this.r.chats.findOrCreateDirect(userAId, userBId);
  }

  async createGroup(name: string, creatorId: string, memberIds: string[]): Promise<Chat> {
    const all = [...new Set([creatorId, ...memberIds])];
    if (all.length < 2) throw badRequest('A group needs at least 2 distinct members');
    await this.assertUsersExist(all);
    return this.r.chats.createGroup(name, creatorId, all);
  }

  async get(chatId: string, requesterId: string): Promise<Chat> {
    const chat = await this.requireChat(chatId);
    if (!chat.memberIds.includes(requesterId)) throw forbidden('Not a member of this chat');
    return chat;
  }

  async listForUser(userId: string): Promise<Chat[]> {
    const u = await this.r.users.findById(userId);
    if (!u) throw notFound('User not found');
    return this.r.chats.listByUser(userId);
  }

  async addMember(chatId: string, requesterId: string, userId: string): Promise<Chat> {
    const chat = await this.requireChat(chatId);
    if (chat.type !== 'group') throw badRequest('Members can only be managed in group chats');
    if (!chat.adminIds.includes(requesterId)) throw forbidden('Only group admins can add members');
    await this.assertUsersExist([userId]);
    await this.r.chats.addMember(chatId, userId);
    return this.requireChat(chatId);
  }

  async removeMember(chatId: string, requesterId: string, userId: string): Promise<void> {
    const chat = await this.requireChat(chatId);
    if (chat.type !== 'group') throw badRequest('Members can only be managed in group chats');
    if (!chat.memberIds.includes(requesterId)) throw forbidden('Not a member of this chat');
    if (!chat.memberIds.includes(userId)) throw notFound('User is not a member of this chat');
    if (requesterId !== userId && !chat.adminIds.includes(requesterId)) {
      throw forbidden('Only admins can remove other members');
    }
    if (chat.adminIds.includes(userId) && chat.adminIds.length === 1 && chat.memberIds.length > 1) {
      throw conflict('The last admin cannot leave; add another admin or remove everyone first');
    }
    await this.r.chats.removeMember(chatId, userId);
  }
}


export class MessageService {
  constructor(private readonly r: Repos) {}

  private async assertMember(chatId: string, userId: string): Promise<void> {
    const role = await this.r.chats.getMemberRole(chatId, userId); // single indexed PK lookup
    if (role) return;
    if (!(await this.r.chats.findById(chatId))) throw notFound('Chat not found');
    throw forbidden('Not a member of this chat');
  }

  private async requireMessage(chatId: string, messageId: string): Promise<Message> {
    const m = await this.r.messages.get(chatId, messageId);
    if (!m) throw notFound('Message not found');
    return m;
  }

  async send(chatId: string, senderId: string, text: string): Promise<Message> {
    await this.assertMember(chatId, senderId);
    return this.r.messages.create(chatId, senderId, text);
  }

  async list(chatId: string, userId: string, limit: number, before?: string): Promise<{ messages: Message[]; nextCursor: string | null }> {
    await this.assertMember(chatId, userId);
    const messages = await this.r.messages.list(chatId, limit, before);
    if (messages === null) throw badRequest('Unknown "before" cursor');
    // A full page means there may be older messages; the oldest id in the page is the next cursor.
    const nextCursor = messages.length === limit ? (messages[0]?.id ?? null) : null;
    return { messages, nextCursor };
  }

  async markRead(chatId: string, messageId: string, userId: string): Promise<Message> {
    await this.assertMember(chatId, userId);
    const msg = await this.requireMessage(chatId, messageId);
    if (msg.senderId === userId) throw badRequest('You cannot mark your own message as read');
    const updated = await this.r.messages.markRead(chatId, messageId, userId);
    if (!updated) throw notFound('Message not found');
    return updated;
  }

  async setLastSeen(chatId: string, userId: string, messageId: string): Promise<LastSeen> {
    await this.assertMember(chatId, userId);
    const res = await this.r.messages.setLastSeen(chatId, userId, messageId);
    if (!res) throw notFound('Message not found');
    return res;
  }

  async listLastSeen(chatId: string, userId: string): Promise<LastSeen[]> {
    await this.assertMember(chatId, userId);
    return this.r.messages.listLastSeen(chatId);
  }

  async edit(chatId: string, messageId: string, userId: string, text: string): Promise<Message> {
    await this.assertMember(chatId, userId);
    const msg = await this.requireMessage(chatId, messageId);
    if (msg.senderId !== userId) throw forbidden('Only the sender can edit a message');
    if (msg.deleted) throw conflict('Message was deleted');
    const updated = await this.r.messages.edit(chatId, messageId, text);
    if (!updated) throw notFound('Message not found');
    return updated;
  }

  async delete(chatId: string, messageId: string, userId: string): Promise<Message> {
    await this.assertMember(chatId, userId);
    const msg = await this.requireMessage(chatId, messageId);
    if (msg.senderId !== userId) throw forbidden('Only the sender can delete a message');
    if (msg.deleted) return msg; // idempotent
    const updated = await this.r.messages.softDelete(chatId, messageId);
    if (!updated) throw notFound('Message not found');
    return updated;
  }
}

export interface Services {
  users: UserService;
  chats: ChatService;
  messages: MessageService;
}

export function createServices(repos: Repos): Services {
  return { users: new UserService(repos), chats: new ChatService(repos), messages: new MessageService(repos) };
}
