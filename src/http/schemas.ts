import { z } from 'zod';
import { AppError } from './errors';

export const uuid = z.string().uuid();
export const messageId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, 'invalid message id');
const text = z.string().trim().min(1, 'text must not be empty').max(4000);

export const createUserBody = z.object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254) });
export const createChatBody = z.object({ userAId: uuid, userBId: uuid });
export const createGroupBody = z.object({
  name: z.string().trim().min(1).max(100),
  creatorId: uuid,
  memberIds: z.array(uuid).max(255),
});
export const addMemberBody = z.object({ requesterId: uuid, userId: uuid });
export const sendBody = z.object({ senderId: uuid, text });
export const editBody = z.object({ userId: uuid, text });
export const userBody = z.object({ userId: uuid });
export const lastSeenBody = z.object({ userId: uuid, messageId });
export const listQuery = z.object({
  userId: uuid,
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: messageId.optional(),
});

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Invalid request',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return r.data;
}
