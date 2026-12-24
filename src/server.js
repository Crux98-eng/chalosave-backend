import { createApp } from './app.js';
import { createServer } from 'node:http';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { initializeGroupChat } from './realtime/groupChat.js';

const app = createApp();
const server = createServer(app);
const chat = initializeGroupChat(server);
async function start() {
    await connectDatabase();
    server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'ChaloSave API listening'));
}

async function shutdown(signal) {
    logger.info({ signal }, 'Graceful shutdown started');
    if (!server.listening) {
        await disconnectDatabase();
        process.exit(0);
        return;
    }
    chat.close(async () => {
        await disconnectDatabase();
        process.exit(0);
    });
} process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT')); start().catch((error) => {
    logger.fatal({ err: error }, 'Unable to start server'); process.exit(1);
});
