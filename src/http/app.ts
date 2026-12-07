import express, { type ErrorRequestHandler, type Express, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { Chat } from '../domain/types';
import type { Services } from '../services/services';
import { AppError } from './errors';
import * as S from './schemas';

type Handler = (req: Request, res: Response) => Promise<void>;

const h = (fn: Handler): RequestHandler => (req, res, next) => {
  fn(req, res).catch(next);
};

const presentChat = (c: Chat) => ({
  chatId: c.id,
  type: c.type,
  name: c.name,
  memberIds: c.memberIds,
  adminIds: c.adminIds,
  createdBy: c.createdBy,
  createdAt: c.createdAt,
});

const callerId = (req: Request): unknown => req.query.userId ?? req.header('x-user-id');

export function createApp(s: Services): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });


  app.post('/users', h(async (req, res) => {
    const b = S.parse(S.createUserBody, req.body);
    res.status(201).json(await s.users.create(b.name, b.email));
  }));

  app.get('/users/:userId', h(async (req, res) => {
    const { userId } = S.parse(z.object({ userId: S.uuid }), req.params);
    res.json(await s.users.get(userId));
  }));

  app.post('/chat/create', h(async (req, res) => {
    const b = S.parse(S.createChatBody, req.body);
    const { chat, created } = await s.chats.createOrGetDirect(b.userAId, b.userBId);
    res.status(created ? 201 : 200).json({ chatId: chat.id, created });
  }));

  app.post('/chat/group', h(async (req, res) => {
    const b = S.parse(S.createGroupBody, req.body);
    res.status(201).json(presentChat(await s.chats.createGroup(b.name, b.creatorId, b.memberIds)));
  }));

  app.get('/chat/:chatId', h(async (req, res) => {
    const { chatId } = S.parse(z.object({ chatId: S.uuid }), req.params);
    const userId = S.parse(S.uuid, callerId(req));
    res.json(presentChat(await s.chats.get(chatId, userId)));
  }));

  app.post('/chat/:chatId/members', h(async (req, res) => {
    const { chatId } = S.parse(z.object({ chatId: S.uuid }), req.params);
    const b = S.parse(S.addMemberBody, req.body);
    res.status(201).json(presentChat(await s.chats.addMember(chatId, b.requesterId, b.userId)));
  }));

  app.delete('/chat/:chatId/members/:userId', h(async (req, res) => {
    const p = S.parse(z.object({ chatId: S.uuid, userId: S.uuid }), req.params);
    const requesterId = S.parse(S.uuid, req.query.requesterId ?? req.header('x-user-id'));
    await s.chats.removeMember(p.chatId, requesterId, p.userId);
    res.status(204).end();
  }));


  app.post('/chat/:chatId/message/send', h(async (req, res) => {
    const { chatId } = S.parse(z.object({ chatId: S.uuid }), req.params);
    const b = S.parse(S.sendBody, req.body);
    res.status(201).json(await s.messages.send(chatId, b.senderId, b.text));
  }));

  app.get('/chat/:chatId/messages', h(async (req, res) => {
    const { chatId } = S.parse(z.object({ chatId: S.uuid }), req.params);
    const q = S.parse(S.listQuery, { ...req.query, userId: callerId(req) });
    res.json(await s.messages.list(chatId, q.userId, q.limit, q.before));
  }));

  // ------------------------------------------------------------ 4. mark read
  app.post('/chat/:chatId/message/:messageId/read', h(async (req, res) => {
    const p = S.parse(z.object({ chatId: S.uuid, messageId: S.messageId }), req.params);
    const b = S.parse(S.userBody, req.body);
    res.json(await s.messages.markRead(p.chatId, p.messageId, b.userId));
  }));


  app.post('/chat/:chatId/lastseen', h(async (req, res) => {
    const { chatId } = S.parse(z.object({ chatId: S.uuid }), req.params);
    const b = S.parse(S.lastSeenBody, req.body);
    res.json(await s.messages.setLastSeen(chatId, b.userId, b.messageId));
  }));

  app.get('/chat/:chatId/lastseen', h(async (req, res) => {
    const { chatId } = S.parse(z.object({ chatId: S.uuid }), req.params);
    const userId = S.parse(S.uuid, callerId(req));
    res.json({ lastSeen: await s.messages.listLastSeen(chatId, userId) });
  }));

  app.get('/user/:userId/chats', h(async (req, res) => {
    const { userId } = S.parse(z.object({ userId: S.uuid }), req.params);
    const chats = await s.chats.listForUser(userId);
    res.json({ chats: chats.map(presentChat) });
  }));

  app.patch('/chat/:chatId/message/:messageId', h(async (req, res) => {
    const p = S.parse(z.object({ chatId: S.uuid, messageId: S.messageId }), req.params);
    const b = S.parse(S.editBody, req.body);
    res.json(await s.messages.edit(p.chatId, p.messageId, b.userId, b.text));
  }));

  app.delete('/chat/:chatId/message/:messageId', h(async (req, res) => {
    const p = S.parse(z.object({ chatId: S.uuid, messageId: S.messageId }), req.params);
    const userId = S.parse(S.uuid, callerId(req));
    res.json(await s.messages.delete(p.chatId, p.messageId, userId));
  }));


  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'ROUTE_NOT_FOUND', message: 'Route not found' } });
  });

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    if ((err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Malformed JSON body' } });
      return;
    }
    console.error(err); 
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } });
  };
  app.use(onError);

  return app;
}
