import { loadEnv } from './config/env';
import { createPool } from './db/pool';
import { createFirestore } from './firebase/firestore';
import { createApp } from './http/app';
import { FirestoreMessageRepository } from './repositories/firestoreMessages';
import { PgChatRepository, PgUserRepository } from './repositories/postgres';
import { createServices } from './services/services';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL);
const firestore = createFirestore(env);

const services = createServices({
  users: new PgUserRepository(pool),
  chats: new PgChatRepository(pool),
  messages: new FirestoreMessageRepository(firestore),
});

const server = createApp(services).listen(env.PORT, () => {
  console.log(`chat-backend listening on :${env.PORT} (firestore: ${env.FIRESTORE_EMULATOR_HOST ?? 'cloud'})`);
});

const shutdown = (): void => {
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
