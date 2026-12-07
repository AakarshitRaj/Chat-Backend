import { FieldPath, FieldValue, Timestamp, type DocumentData, type DocumentSnapshot, type Firestore } from 'firebase-admin/firestore';
import type { LastSeen, Message } from '../domain/types';
import type { MessageRepository } from './interfaces';

const iso = (t: unknown): string | null => (t instanceof Timestamp ? t.toDate().toISOString() : null);

function toMessage(chatId: string, snap: DocumentSnapshot): Message {
  const d = (snap.data() ?? {}) as DocumentData;
  const readBy: Record<string, string> = {};
  for (const [uid, ts] of Object.entries((d.readBy ?? {}) as Record<string, unknown>)) {
    const v = iso(ts);
    if (v) readBy[uid] = v;
  }
  const deleted = d.deleted === true;
  return {
    id: snap.id,
    chatId,
    senderId: String(d.senderId),
    text: deleted ? '' : String(d.text ?? ''),
    createdAt: iso(d.createdAt) ?? new Date(0).toISOString(),
    editedAt: iso(d.editedAt),
    deleted,
    readBy,
  };
}

export class FirestoreMessageRepository implements MessageRepository {
  constructor(private readonly db: Firestore) {}

  private messages(chatId: string) {
    return this.db.collection('chats').doc(chatId).collection('messages');
  }
  private member(chatId: string, userId: string) {
    return this.db.collection('chats').doc(chatId).collection('members').doc(userId);
  }

  async create(chatId: string, senderId: string, text: string): Promise<Message> {
    const ref = this.messages(chatId).doc(); // auto-id, generated client side (no read needed)
    await ref.create({
      senderId,
      text,
      createdAt: FieldValue.serverTimestamp(),
      editedAt: null,
      deleted: false,
      readBy: {},
    });
    return toMessage(chatId, await ref.get()); 
  }

  async list(chatId: string, limit: number, beforeId?: string): Promise<Message[] | null> {
    let q = this.messages(chatId).orderBy('createdAt', 'desc').limit(limit);
    if (beforeId) {
      const cursor = await this.messages(chatId).doc(beforeId).get();
      if (!cursor.exists) return null;
      q = q.startAfter(cursor);
    }
    const snap = await q.get();
    return snap.docs.map((d) => toMessage(chatId, d)).reverse(); 
  }

  async get(chatId: string, messageId: string): Promise<Message | null> {
    const snap = await this.messages(chatId).doc(messageId).get();
    return snap.exists ? toMessage(chatId, snap) : null;
  }

  async markRead(chatId: string, messageId: string, userId: string): Promise<Message | null> {
    const ref = this.messages(chatId).doc(messageId);
    const found = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      const already = (snap.data()?.readBy ?? {})[userId];
      if (!already) {
        tx.update(ref, new FieldPath('readBy', userId), FieldValue.serverTimestamp());
      }
      return true;
    });
    return found ? this.get(chatId, messageId) : null;
  }

  async setLastSeen(chatId: string, userId: string, messageId: string): Promise<LastSeen | null> {
    const msgRef = this.messages(chatId).doc(messageId);
    const memberRef = this.member(chatId, userId);

    return this.db.runTransaction(async (tx) => {
      // all reads first, then writes (Firestore transaction rule)
      const [msgSnap, memberSnap] = await Promise.all([tx.get(msgRef), tx.get(memberRef)]);
      if (!msgSnap.exists) return null;

      const newAt = msgSnap.data()?.createdAt as Timestamp | undefined;
      const cur = memberSnap.data();
      const curAt = cur?.lastSeenMessageAt as Timestamp | undefined;

      if (cur && curAt && newAt && curAt.toMillis() >= newAt.toMillis()) {
        return { userId, messageId: String(cur.lastSeenMessageId), updatedAt: iso(cur.updatedAt) };
      }
      tx.set(memberRef, {
        lastSeenMessageId: messageId,
        lastSeenMessageAt: newAt ?? FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { userId, messageId, updatedAt: new Date().toISOString() };
    });
  }

  async listLastSeen(chatId: string): Promise<LastSeen[]> {
    const snap = await this.db.collection('chats').doc(chatId).collection('members').get();
    return snap.docs.map((d) => ({
      userId: d.id,
      messageId: (d.data().lastSeenMessageId as string | undefined) ?? null,
      updatedAt: iso(d.data().updatedAt),
    }));
  }

  async edit(chatId: string, messageId: string, text: string): Promise<Message | null> {
    const ref = this.messages(chatId).doc(messageId);
    try {
      await ref.update({ text, editedAt: FieldValue.serverTimestamp() });
    } catch (err) {
      if ((err as { code?: number }).code === 5) return null; // NOT_FOUND
      throw err;
    }
    return this.get(chatId, messageId);
  }

  async softDelete(chatId: string, messageId: string): Promise<Message | null> {
    const ref = this.messages(chatId).doc(messageId);
    try {
      await ref.update({ deleted: true, text: '', editedAt: FieldValue.serverTimestamp() });
    } catch (err) {
      if ((err as { code?: number }).code === 5) return null;
      throw err;
    }
    return this.get(chatId, messageId);
  }
}
