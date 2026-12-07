import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/http/app';
import { createServices } from '../src/services/services';
import { FakeChats, FakeMessages, FakeUsers } from './fakes';

let api: ReturnType<typeof request>;
let alice: string, bob: string, carol: string;

const mkUser = async (name: string) =>
  (await api.post('/users').send({ name, email: `${name}@example.com` })).body.id as string;
const directChat = async (a: string, b: string) =>
  (await api.post('/chat/create').send({ userAId: a, userBId: b })).body.chatId as string;
const send = async (chatId: string, senderId: string, text: string) =>
  (await api.post(`/chat/${chatId}/message/send`).send({ senderId, text })).body as { id: string };

beforeEach(async () => {
  const services = createServices({ users: new FakeUsers(), chats: new FakeChats(), messages: new FakeMessages() });
  api = request(createApp(services));
  [alice, bob, carol] = [await mkUser('alice'), await mkUser('bob'), await mkUser('carol')];
});

describe('POST /chat/create', () => {
  it('creates once, then returns the same chat for (A,B) and (B,A)', async () => {
    const first = await api.post('/chat/create').send({ userAId: alice, userBId: bob });
    const again = await api.post('/chat/create').send({ userAId: alice, userBId: bob });
    const swapped = await api.post('/chat/create').send({ userAId: bob, userBId: alice });
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.chatId).toBe(first.body.chatId);
    expect(swapped.body.chatId).toBe(first.body.chatId);
  });
  it('rejects self-chat, unknown users and bad ids', async () => {
    expect((await api.post('/chat/create').send({ userAId: alice, userBId: alice })).status).toBe(400);
    expect((await api.post('/chat/create').send({ userAId: alice, userBId: '11111111-1111-4111-8111-111111111111' })).status).toBe(404);
    expect((await api.post('/chat/create').send({ userAId: 'x', userBId: bob })).status).toBe(400);
  });
});

describe('messages', () => {
  it('sends and lists in timestamp order, with pagination cursor', async () => {
    const chat = await directChat(alice, bob);
    const ids: string[] = [];
    for (const t of ['one', 'two', 'three']) ids.push((await send(chat, alice, t)).id);

    const all = await api.get(`/chat/${chat}/messages`).query({ userId: bob });
    expect(all.body.messages.map((m: { text: string }) => m.text)).toEqual(['one', 'two', 'three']);
    expect(all.body.nextCursor).toBeNull();

    const page1 = await api.get(`/chat/${chat}/messages`).query({ userId: bob, limit: 2 });
    expect(page1.body.messages.map((m: { text: string }) => m.text)).toEqual(['two', 'three']);
    const page2 = await api.get(`/chat/${chat}/messages`).query({ userId: bob, limit: 2, before: page1.body.nextCursor });
    expect(page2.body.messages.map((m: { text: string }) => m.text)).toEqual(['one']);
  });
  it('blocks non-members and validates input', async () => {
    const chat = await directChat(alice, bob);
    expect((await api.post(`/chat/${chat}/message/send`).send({ senderId: carol, text: 'hi' })).status).toBe(403);
    expect((await api.get(`/chat/${chat}/messages`).query({ userId: carol })).status).toBe(403);
    expect((await api.post(`/chat/${chat}/message/send`).send({ senderId: alice, text: '   ' })).status).toBe(400);
    expect((await api.get(`/chat/${chat}/messages`)).status).toBe(400);
    expect((await api.post(`/chat/11111111-1111-4111-8111-111111111111/message/send`).send({ senderId: alice, text: 'x' })).status).toBe(404);
  });
});

describe('read receipts & last seen', () => {
  it('records a read receipt once (idempotent) and refuses reading your own message', async () => {
    const chat = await directChat(alice, bob);
    const m = await send(chat, alice, 'hello');
    const r1 = await api.post(`/chat/${chat}/message/${m.id}/read`).send({ userId: bob });
    const r2 = await api.post(`/chat/${chat}/message/${m.id}/read`).send({ userId: bob });
    expect(r1.status).toBe(200);
    expect(Object.keys(r1.body.readBy)).toEqual([bob]);
    expect(r2.body.readBy[bob]).toBe(r1.body.readBy[bob]);
    expect((await api.post(`/chat/${chat}/message/${m.id}/read`).send({ userId: alice })).status).toBe(400);
    expect((await api.post(`/chat/${chat}/message/nope/read`).send({ userId: bob })).status).toBe(404);
  });
  it('last seen only moves forward', async () => {
    const chat = await directChat(alice, bob);
    const m1 = await send(chat, alice, '1');
    const m2 = await send(chat, alice, '2');
    await api.post(`/chat/${chat}/lastseen`).send({ userId: bob, messageId: m2.id });
    const back = await api.post(`/chat/${chat}/lastseen`).send({ userId: bob, messageId: m1.id });
    expect(back.body.messageId).toBe(m2.id);
    const list = await api.get(`/chat/${chat}/lastseen`).query({ userId: alice });
    expect(list.body.lastSeen).toHaveLength(1);
    expect((await api.post(`/chat/${chat}/lastseen`).send({ userId: bob, messageId: 'missing' })).status).toBe(404);
  });
});

describe('GET /user/:id/chats', () => {
  it('lists chats with member ids', async () => {
    const c1 = await directChat(alice, bob);
    await directChat(bob, carol);
    const res = await api.get(`/user/${alice}/chats`);
    expect(res.status).toBe(200);
    expect(res.body.chats).toHaveLength(1);
    expect(res.body.chats[0].chatId).toBe(c1);
    expect(res.body.chats[0].memberIds.sort()).toEqual([alice, bob].sort());
    expect((await api.get(`/user/${bob}/chats`)).body.chats).toHaveLength(2);
  });
});

describe('bonus: edit / delete', () => {
  it('only the sender can edit/delete; delete is a tombstone', async () => {
    const chat = await directChat(alice, bob);
    const m = await send(chat, alice, 'typo');
    expect((await api.patch(`/chat/${chat}/message/${m.id}`).send({ userId: bob, text: 'x' })).status).toBe(403);
    const edited = await api.patch(`/chat/${chat}/message/${m.id}`).send({ userId: alice, text: 'fixed' });
    expect(edited.body.text).toBe('fixed');
    expect(edited.body.editedAt).not.toBeNull();
    expect((await api.delete(`/chat/${chat}/message/${m.id}`).query({ userId: bob })).status).toBe(403);
    const del = await api.delete(`/chat/${chat}/message/${m.id}`).query({ userId: alice });
    expect(del.body).toMatchObject({ deleted: true, text: '' });
    expect((await api.patch(`/chat/${chat}/message/${m.id}`).send({ userId: alice, text: 'again' })).status).toBe(409);
  });
});

describe('bonus: group chats', () => {
  it('admin can add/remove; members cannot; last admin cannot leave', async () => {
    const g = await api.post('/chat/group').send({ name: 'team', creatorId: alice, memberIds: [bob] });
    expect(g.status).toBe(201);
    expect(g.body.adminIds).toEqual([alice]);
    const id = g.body.chatId as string;

    expect((await api.post(`/chat/${id}/members`).send({ requesterId: bob, userId: carol })).status).toBe(403);
    const added = await api.post(`/chat/${id}/members`).send({ requesterId: alice, userId: carol });
    expect(added.body.memberIds).toContain(carol);

    expect((await api.delete(`/chat/${id}/members/${carol}`).query({ requesterId: bob })).status).toBe(403);
    expect((await api.delete(`/chat/${id}/members/${bob}`).query({ requesterId: bob })).status).toBe(204); // leave
    expect((await api.delete(`/chat/${id}/members/${alice}`).query({ requesterId: alice })).status).toBe(409);

    expect((await send(id, carol, 'hello group')).id).toBeTruthy();
    expect((await api.post(`/chat/${id}/message/send`).send({ senderId: bob, text: 'x' })).status).toBe(403);
  });
  it('direct chats cannot be managed as groups', async () => {
    const chat = await directChat(alice, bob);
    expect((await api.post(`/chat/${chat}/members`).send({ requesterId: alice, userId: carol })).status).toBe(400);
  });
});

describe('infra errors', () => {
  it('returns JSON 404 for unknown routes and 400 for malformed JSON', async () => {
    expect((await api.get('/nope')).status).toBe(404);
    const bad = await api.post('/chat/create').set('Content-Type', 'application/json').send('{oops');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });
});
