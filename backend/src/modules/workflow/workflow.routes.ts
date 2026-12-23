import { Router } from 'express';
import { workflowController } from './workflow.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/authorize.js';
import { auditAction } from '../../middleware/audit.js';
import { LAB_STAFF_ROLES, ORDER_READ_ROLES, PATHOLOGIST_ROLES } from '../../config/permissions.js';

export const workflowRouter = Router();

workflowRouter.post('/orders/:id/samples', authenticate, requireRole(...LAB_STAFF_ROLES), auditAction('PHI_SAMPLE_COLLECT', 'Sample', (req) => String(req.params.id)), workflowController.collectSample);
workflowRouter.patch('/samples/:id/receive', authenticate, requireRole(...LAB_STAFF_ROLES), auditAction('PHI_SAMPLE_RECEIVE', 'Sample', (req) => String(req.params.id)), workflowController.receiveSample);
workflowRouter.patch('/samples/:id/reject', authenticate, requireRole(...LAB_STAFF_ROLES), auditAction('PHI_SAMPLE_REJECT', 'Sample', (req) => String(req.params.id)), workflowController.rejectSample);

workflowRouter.post('/orders/:id/results', authenticate, requireRole(...LAB_STAFF_ROLES), auditAction('PHI_RESULT_ENTER', 'ResultRecord', (req) => String(req.params.id)), workflowController.enterResults);
workflowRouter.post('/orders/:id/results/validate', authenticate, requireRole(...LAB_STAFF_ROLES), auditAction('PHI_RESULT_VALIDATE', 'ResultRecord', (req) => String(req.params.id)), workflowController.validateResults);
workflowRouter.post('/orders/:id/results/authorize', authenticate, requireRole(...PATHOLOGIST_ROLES), auditAction('PHI_RESULT_AUTHORIZE', 'ResultRecord', (req) => String(req.params.id)), workflowController.authorizeResults);
workflowRouter.post('/orders/:id/results/amend', authenticate, requireRole(...PATHOLOGIST_ROLES), auditAction('PHI_RESULT_AMEND', 'ResultRecord', (req) => String(req.params.id)), workflowController.amendResults);

workflowRouter.post('/orders/:id/reports/release', authenticate, requireRole(...PATHOLOGIST_ROLES), auditAction('PHI_REPORT_RELEASE', 'ReportDocument', (req) => String(req.params.id)), workflowController.releaseReport);
workflowRouter.get('/reports/:reportNumber/download', authenticate, requireRole(...ORDER_READ_ROLES), auditAction('PHI_REPORT_DOWNLOAD', 'ReportDocument', (req) => String(req.params.reportNumber)), workflowController.downloadReport);
