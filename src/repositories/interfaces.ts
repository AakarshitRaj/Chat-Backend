import type { Chat, LastSeen, MemberRole, Message, User } from '../domain/types';

export interface UserRepository {
  create(name: string, email: string): Promise<User>; // throws EmailTakenError
  findById(id: string): Promise<User | null>;
  findManyByIds(ids: string[]): Promise<User[]>;
}

export class EmailTakenError extends Error {}

export interface ChatRepository {
  findOrCreateDirect(userA: string, userB: string): Promise<{ chat: Chat; created: boolean }>;
  createGroup(name: string, createdBy: string, memberIds: string[]): Promise<Chat>;
  findById(chatId: string): Promise<Chat | null>;
  listByUser(userId: string): Promise<Chat[]>;
  getMemberRole(chatId: string, userId: string): Promise<MemberRole | null>;
  addMember(chatId: string, userId: string): Promise<void>;
  removeMember(chatId: string, userId: string): Promise<void>;
}

export interface MessageRepository {
  create(chatId: string, senderId: string, text: string): Promise<Message>;
  list(chatId: string, limit: number, beforeId?: string): Promise<Message[] | null>; 
  get(chatId: string, messageId: string): Promise<Message | null>;
  markRead(chatId: string, messageId: string, userId: string): Promise<Message | null>;

  setLastSeen(chatId: string, userId: string, messageId: string): Promise<LastSeen | null>;
  listLastSeen(chatId: string): Promise<LastSeen[]>;
  edit(chatId: string, messageId: string, text: string): Promise<Message | null>;
  softDelete(chatId: string, messageId: string): Promise<Message | null>;
}
