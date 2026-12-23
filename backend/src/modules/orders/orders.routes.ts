import { Router } from 'express';
import { ordersController } from './orders.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/authorize.js';
import { auditAction } from '../../middleware/audit.js';
import { ORDER_READ_ROLES, ORDER_STATUS_UPDATE_ROLES } from '../../config/permissions.js';

export const ordersRouter = Router();

ordersRouter.post('/', authenticate, requireRole(...ORDER_STATUS_UPDATE_ROLES), auditAction('PHI_ORDER_CREATE', 'LabOrder'), ordersController.create);
ordersRouter.get('/', authenticate, requireRole(...ORDER_READ_ROLES), auditAction('PHI_ORDER_LIST', 'LabOrder'), ordersController.list);
ordersRouter.get('/:id', authenticate, requireRole(...ORDER_READ_ROLES), auditAction('PHI_ORDER_READ', 'LabOrder', (req) => String(req.params.id)), ordersController.getById);
ordersRouter.patch('/:id/status', authenticate, requireRole(...ORDER_STATUS_UPDATE_ROLES), auditAction('PHI_ORDER_STATUS_UPDATE', 'LabOrder', (req) => String(req.params.id)), ordersController.updateStatus);
ordersRouter.put('/:id/status', authenticate, requireRole(...ORDER_STATUS_UPDATE_ROLES), auditAction('PHI_ORDER_STATUS_UPDATE', 'LabOrder', (req) => String(req.params.id)), ordersController.updateStatus);

// The former PATCH/PUT /:id/upload-report route remains removed (M0, T-002).
// Report release goes through the pathologist authorization workflow in Phase 2.
