import { Router } from 'express';
import { prescriptionsController } from './prescriptions.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/authorize.js';
import { auditAction } from '../../middleware/audit.js';
import {
  PRESCRIPTION_CREATE_ROLES,
  PRESCRIPTION_READ_ROLES,
  PRESCRIPTION_UPDATE_ROLES,
} from '../../config/permissions.js';

export const prescriptionsRouter = Router();

prescriptionsRouter.post(
  '/',
  authenticate,
  requireRole(...PRESCRIPTION_CREATE_ROLES),
  auditAction('PHI_PRESCRIPTION_CREATE', 'Prescription'),
  prescriptionsController.create
);
prescriptionsRouter.get(
  '/',
  authenticate,
  requireRole(...PRESCRIPTION_READ_ROLES),
  auditAction('PHI_PRESCRIPTION_LIST', 'Prescription'),
  prescriptionsController.list
);
prescriptionsRouter.patch(
  '/:id',
  authenticate,
  requireRole(...PRESCRIPTION_UPDATE_ROLES),
  auditAction('PHI_PRESCRIPTION_UPDATE', 'Prescription', (req) => String(req.params.id)),
  prescriptionsController.update
);
