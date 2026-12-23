import { Router } from 'express';
import { patientsController } from './patients.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/authorize.js';
import { auditAction } from '../../middleware/audit.js';
import { LAB_STAFF_ROLES, PATIENT_LIST_ROLES, PATIENT_READ_ROLES } from '../../config/permissions.js';

export const patientsRouter = Router();

patientsRouter.post(
  '/',
  authenticate,
  requireRole(...LAB_STAFF_ROLES),
  auditAction('PHI_PATIENT_CREATE', 'Patient'),
  patientsController.create
);

patientsRouter.get(
  '/',
  authenticate,
  requireRole(...PATIENT_LIST_ROLES),
  auditAction('PHI_PATIENT_LIST', 'Patient'),
  patientsController.list
);
patientsRouter.get(
  '/:id',
  authenticate,
  requireRole(...PATIENT_READ_ROLES),
  auditAction('PHI_PATIENT_READ', 'Patient', (req) => String(req.params.id)),
  patientsController.getById
);
