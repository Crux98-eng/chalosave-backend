import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { adminAuditLogsQuerySchema, adminUsersQuerySchema, adminUserStatusSchema } from '../validators/schemas.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { adminListUsers, setUserStatus } from '../controllers/user.controller.js';
import { auditLogs, systemStats } from '../controllers/admin.controller.js';

const router = Router();
router.use(authenticate, authorize('ADMIN', 'SUPER_ADMIN'));
router.get('/users', validate(adminUsersQuerySchema), asyncHandler(adminListUsers));
router.patch('/users/:id/status', validate(adminUserStatusSchema), asyncHandler(setUserStatus));
router.get('/stats', asyncHandler(systemStats));
router.get('/audit-logs', validate(adminAuditLogsQuerySchema), asyncHandler(auditLogs));
export default router;
