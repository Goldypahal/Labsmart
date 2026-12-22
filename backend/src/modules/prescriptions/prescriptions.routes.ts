import { Router } from 'express';
import { prescriptionsController } from './prescriptions.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/authorize.js';

const LAB_STAFF = ['SUPER_ADMIN', 'LAB_ADMIN', 'LAB_SUPERVISOR', 'LAB_TECHNICIAN', 'RECEPTIONIST'];
const READ_ROLES = [...LAB_STAFF, 'DOCTOR', 'PATIENT'];

export const prescriptionsRouter = Router();

prescriptionsRouter.post('/', authenticate, requireRole('DOCTOR'), prescriptionsController.create);
prescriptionsRouter.get('/', authenticate, requireRole(...READ_ROLES), prescriptionsController.list);
prescriptionsRouter.patch('/:id', authenticate, requireRole('DOCTOR', 'SUPER_ADMIN'), prescriptionsController.update);
