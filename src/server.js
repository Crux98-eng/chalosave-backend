import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';

const app = createApp();
let server;
async function start() {
    await connectDatabase();
    server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'ChaloSave API listening'));
}

async function shutdown(signal) {
    logger.info({ signal }, 'Graceful shutdown started'); if (server) server.close(async () => {
        await disconnectDatabase(); process.exit(0);
    });
    else process.exit(0);
} process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT')); start().catch((error) => {
    logger.fatal({ err: error }, 'Unable to start server'); process.exit(1);
});
