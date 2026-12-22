import { Router } from 'express';
import { reviewsController } from './reviews.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/authorize.js';
import { REVIEW_MODERATE_ROLES, ROLES } from '../../config/permissions.js';

export const reviewsRouter = Router();

reviewsRouter.get('/', reviewsController.list);
reviewsRouter.post('/', authenticate, requireRole(ROLES.PATIENT), reviewsController.submit);
reviewsRouter.patch('/:id/moderate', authenticate, requireRole(...REVIEW_MODERATE_ROLES), reviewsController.moderate);
