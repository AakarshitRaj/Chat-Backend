export type ChatType = 'direct' | 'group';
export type MemberRole = 'admin' | 'member';

export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string; 
}

export interface Chat {
  id: string;
  type: ChatType;
  name: string | null;
  createdBy: string | null;
  createdAt: string;
  memberIds: string[];
  adminIds: string[];
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  text: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;

  readBy: Record<string, string>;
}

export interface LastSeen {
  userId: string;
  messageId: string | null;
  updatedAt: string | null;
}
