import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { allowedOrigins, env } from './config/env.js';
import { logger } from './utils/logger.js';
import { requestContext, sanitizeInput } from './middleware/requestContext.js';
import { apiLimiter } from './middleware/rateLimiters.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import challengeRoutes from './routes/challenge.routes.js';
import userChallengeRoutes from './routes/userChallenge.routes.js';
import savingsRoutes from './routes/savings.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import groupRoutes from './routes/group.routes.js';
import adminRoutes from './routes/admin.routes.js';
import { openapi } from './docs/openapi.js';
const dotenv = await import('dotenv');
dotenv.config();
export function createApp({ nodeEnv = env.NODE_ENV } = {}) {
    const app = express();
    app.set('trust proxy', 1);
    app.use(requestContext, pinoHttp({ logger, genReqId: (req) => req.id }), helmet(), cors({
        origin(origin, callback) {
            if (nodeEnv === 'development') return callback(null, true);
            if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
            const error = new Error('Origin is not allowed by CORS');
            error.statusCode = 403;
            return callback(error);
        }, credentials: true
    }), express.json({ limit: '100kb' }), sanitizeInput, apiLimiter);
    app.get('/health', (_req, res) => res.status(200).json({ success: true, message: 'ChaloSave API is healthy', data: { environment: nodeEnv } }));
    if (nodeEnv !== 'production') {
        app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi, { explorer: true }));
        app.get('/openapi.json', (_req, res) => res.json(openapi));
    }
    app.use('/api/v1/auth', authRoutes); app.use('/api/v1/users', userRoutes); app.use('/api/v1/challenges', challengeRoutes); app.use('/api/v1/my-challenges', userChallengeRoutes); app.use('/api/v1/savings', savingsRoutes); app.use('/api/v1/dashboard', dashboardRoutes); app.use('/api/v1/notifications', notificationRoutes); app.use('/api/v1/groups', groupRoutes); app.use('/api/v1/admin', adminRoutes); app.use(notFound); app.use(errorHandler); return app;
}
