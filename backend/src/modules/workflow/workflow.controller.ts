import fs from 'node:fs/promises';
import path from 'node:path';
import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { hasAnyRole, LAB_STAFF_ROLES, PATHOLOGIST_ROLES, ROLES } from '../../config/permissions.js';
import { computeAgeYears, computeResultFlag } from '../../utils/reference-flags.js';
import { renderDiagnosticReportPdf } from '../../utils/pdf.js';

const REPORT_STORAGE_DIR = process.env.REPORT_STORAGE_DIR || path.resolve(process.cwd(), 'storage', 'reports');

const collectSampleSchema = z.object({
  barcode: z.string().trim().min(3).max(64),
  specimenType: z.enum(['WHOLE_BLOOD', 'SERUM', 'PLASMA', 'URINE', 'CSF', 'SWAB', 'BIOPSY', 'STOOL']).default('WHOLE_BLOOD'),
  storageLocation: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
});

const rejectSampleSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

const enterResultsSchema = z.object({
  parameters: z
    .array(
      z.object({
        parameterId: z.string().trim().min(1),
        numericValue: z.number().finite().nullable().optional(),
        stringValue: z.string().trim().max(200).nullable().optional(),
        notes: z.string().trim().max(500).optional(),
      })
    )
    .min(1),
});

const amendResultsSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  parameters: enterResultsSchema.shape.parameters,
});

function getUserRoles(req: Request): string[] {
  return req.user?.roles?.length ? req.user.roles : req.user?.role ? [req.user.role] : [];
}

export const workflowController = {
  collectSample: async (req: Request, res: Response): Promise<void> => {
    const orderId = String(req.params.id);
    const { barcode, specimenType, storageLocation, note } = collectSampleSchema.parse(req.body);

    const order = await prisma.labOrder.findUnique({ where: { id: orderId } });
    if (!order) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Order not found.' } });
      return;
    }

    if (!['ORDERED', 'SCHEDULED'].includes(order.status)) {
      res.status(409).json({
        success: false,
        error: { code: 'INVALID_STATE_TRANSITION', message: `Cannot collect sample when order is '${order.status}'.` },
      });
      return;
    }

    const existingBarcode = await prisma.sample.findUnique({ where: { barcode } });
    if (existingBarcode) {
      res.status(409).json({
        success: false,
        error: { code: 'DUPLICATE_BARCODE', message: `Sample barcode '${barcode}' is already in use.` },
      });
      return;
    }

    const now = new Date();
    const sample = await prisma.$transaction(async (tx) => {
      const created = await tx.sample.create({
        data: {
          barcode,
          orderId,
          specimenType,
          status: 'COLLECTED',
          collectedAt: now,
          collectedById: req.user!.id,
          storageLocation: storageLocation ?? null,
          events: {
            create: {
              status: 'COLLECTED',
              actorId: req.user!.id,
              note: note ?? 'Sample collected',
            },
          },
        },
      });
      await tx.labOrder.update({ where: { id: orderId }, data: { status: 'COLLECTED', updatedAt: now } });
      await tx.orderStatusHistory.create({
        data: { orderId, status: 'COLLECTED', changedById: req.user!.id, reason: note ?? 'Sample collected' },
      });
      return created;
    });

    res.status(201).json({ success: true, data: sample });
  },

  receiveSample: async (req: Request, res: Response): Promise<void> => {
    const sampleId = String(req.params.id);
    const sample = await prisma.sample.findUnique({ where: { id: sampleId } });
    if (!sample) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sample not found.' } });
      return;
    }
    if (sample.status !== 'COLLECTED') {
      res.status(409).json({
        success: false,
        error: { code: 'INVALID_STATE_TRANSITION', message: `Cannot receive sample in status '${sample.status}'.` },
      });
      return;
    }

    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      const s = await tx.sample.update({
        where: { id: sampleId },
        data: { status: 'RECEIVED', receivedAt: now, receivedById: req.user!.id, updatedAt: now },
      });
      await tx.sampleEvent.create({
        data: { sampleId, status: 'RECEIVED', actorId: req.user!.id, note: 'Sample received at laboratory' },
      });
      await tx.labOrder.update({ where: { id: sample.orderId }, data: { status: 'RECEIVED', updatedAt: now } });
      await tx.orderStatusHistory.create({
        data: { orderId: sample.orderId, status: 'RECEIVED', changedById: req.user!.id, reason: 'Sample received' },
      });
      return s;
    });

    res.json({ success: true, data: updated });
  },

  rejectSample: async (req: Request, res: Response): Promise<void> => {
    const sampleId = String(req.params.id);
    const { reason } = rejectSampleSchema.parse(req.body);
    const sample = await prisma.sample.findUnique({ where: { id: sampleId } });
    if (!sample) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Sample not found.' } });
      return;
    }
    if (!['COLLECTED', 'RECEIVED'].includes(sample.status)) {
      res.status(409).json({
        success: false,
        error: { code: 'INVALID_STATE_TRANSITION', message: `Cannot reject sample in status '${sample.status}'.` },
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const s = await tx.sample.update({
        where: { id: sampleId },
        data: { status: 'REJECTED', rejectionReason: reason, updatedAt: new Date() },
      });
      await tx.sampleEvent.create({
        data: { sampleId, status: 'REJECTED', actorId: req.user!.id, note: reason },
      });
      return s;
    });

    res.json({ success: true, data: updated });
  },

  enterResults: async (req: Request, res: Response): Promise<void> => {
    const orderId = String(req.params.id);
    const { parameters } = enterResultsSchema.parse(req.body);

    const order = await prisma.labOrder.findUnique({
      where: { id: orderId },
      include: { patient: true },
    });
    if (!order) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Order not found.' } });
      return;
    }
    if (!['RECEIVED', 'PROCESSING', 'RESULT_ENTERED'].includes(order.status)) {
      res.status(409).json({
        success: false,
        error: { code: 'INVALID_STATE_TRANSITION', message: `Cannot enter results when order is '${order.status}'.` },
      });
      return;
    }

    const paramIds = parameters.map((p) => p.parameterId);
    const catalogParams = await prisma.testParameter.findMany({
      where: { id: { in: paramIds } },
      include: { referenceRanges: true },
    });
    const paramMap = new Map(catalogParams.map((p) => [p.id, p]));
    const ageYears = computeAgeYears(order.patient.dateOfBirth);

    const computedRows = parameters.map((input) => {
      const def = paramMap.get(input.parameterId);
      if (!def) {
        throw Object.assign(new Error(`Unknown test parameter '${input.parameterId}'.`), {
          statusCode: 400,
          code: 'UNKNOWN_PARAMETER',
        });
      }
      const flag =
        typeof input.numericValue === 'number'
          ? computeResultFlag(
              input.numericValue,
              { criticalLow: def.criticalLow, criticalHigh: def.criticalHigh, referenceRanges: def.referenceRanges },
              ageYears,
              order.patient.gender
            ).flag
          : 'NORMAL';
      return {
        parameterId: input.parameterId,
        numericValue: input.numericValue ?? null,
        stringValue: input.stringValue ?? null,
        flag,
        notes: input.notes ?? null,
      };
    });

    const record = await prisma.$transaction(async (tx) => {
      const existing = await tx.resultRecord.findFirst({ where: { orderId } });
      const resultRecord = existing
        ? await tx.resultRecord.update({
            where: { id: existing.id },
            data: { status: 'ENTERED', updatedAt: new Date() },
          })
        : await tx.resultRecord.create({
            data: { orderId, status: 'ENTERED', currentVersion: 1 },
          });

      const version = await tx.resultVersion.create({
        data: {
          resultRecordId: resultRecord.id,
          versionNumber: existing ? existing.currentVersion + 1 : 1,
          changedById: req.user!.id,
          amendmentReason: existing ? 'Result re-entry before validation' : 'Initial result entry',
        },
      });

      if (existing) {
        await tx.resultRecord.update({
          where: { id: resultRecord.id },
          data: { currentVersion: version.versionNumber },
        });
      }

      await tx.resultParameter.createMany({
        data: computedRows.map((row) => ({
          resultRecordId: resultRecord.id,
          resultVersionId: version.id,
          ...row,
        })),
      });

      await tx.labOrder.update({ where: { id: orderId }, data: { status: 'RESULT_ENTERED', updatedAt: new Date() } });
      await tx.orderStatusHistory.create({
        data: { orderId, status: 'RESULT_ENTERED', changedById: req.user!.id, reason: 'Results entered' },
      });

      return { ...resultRecord, currentVersion: version.versionNumber, parameters: computedRows };
    });

    res.status(201).json({ success: true, data: record });
  },

  validateResults: async (req: Request, res: Response): Promise<void> => {
    const orderId = String(req.params.id);
    const order = await prisma.labOrder.findUnique({ where: { id: orderId } });
    if (!order) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Order not found.' } });
      return;
    }
    if (order.status !== 'RESULT_ENTERED') {
      res.status(409).json({
        success: false,
        error: { code: 'INVALID_STATE_TRANSITION', message: `Cannot validate order in status '${order.status}'.` },
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.resultRecord.updateMany({ where: { orderId }, data: { status: 'VALIDATED', updatedAt: new Date() } });
      const o = await tx.labOrder.update({ where: { id: orderId }, data: { status: 'VALIDATED', updatedAt: new Date() } });
      await tx.orderStatusHistory.create({
        data: { orderId, status: 'VALIDATED', changedById: req.user!.id, reason: 'Technical validation complete' },
      });
      return o;
    });

    res.json({ success: true, data: updated });
  },

  authorizeResults: async (req: Request, res: Response): Promise<void> => {
    const orderId = String(req.params.id);
    if (!hasAnyRole(getUserRoles(req), PATHOLOGIST_ROLES)) {
      res.status(403).json({
        success: false,
        error: { code: 'PATHOLOGIST_REQUIRED', message: 'Only an authorized pathologist may sign off results.' },
      });
      return;
    }

    const order = await prisma.labOrder.findUnique({ where: { id: orderId } });
    if (!order) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Order not found.' } });
      return;
    }
    if (order.status !== 'VALIDATED') {
      res.status(409).json({
        success: false,
        error: { code: 'INVALID_STATE_TRANSITION', message: `Cannot authorize order in status '${order.status}'.` },
      });
      return;
    }

    const doctor = await prisma.doctor.findUnique({ where: { userId: req.user!.id } });
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      await tx.resultRecord.updateMany({
        where: { orderId },
        data: { status: 'VERIFIED', verifiedById: doctor?.id ?? null, verifiedAt: now, updatedAt: now },
      });
      const o = await tx.labOrder.update({ where: { id: orderId }, data: { status: 'VERIFIED', updatedAt: now } });
      await tx.orderStatusHistory.create({
        data: { orderId, status: 'VERIFIED', changedById: req.user!.id, reason: 'Pathologist electronic sign-off' },
      });
      return o;
    });

    res.json({ success: true, data: updated });
  },

  amendResults: async (req: Request, res: Response): Promise<void> => {
    const orderId = String(req.params.id);
    const { reason, parameters } = amendResultsSchema.parse(req.body);

    if (!hasAnyRole(getUserRoles(req), PATHOLOGIST_ROLES)) {
      res.status(403).json({
        success: false,
        error: { code: 'PATHOLOGIST_REQUIRED', message: 'Only an authorized pathologist may amend results.' },
      });
      return;
    }

    const order = await prisma.labOrder.findUnique({ where: { id: orderId }, include: { patient: true } });
    if (!order) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Order not found.' } });
      return;
    }

    const existing = await prisma.resultRecord.findFirst({ where: { orderId } });
    if (!existing) {
      res.status(404).json({ success: false, error: { code: 'RESULT_NOT_FOUND', message: 'No result record to amend.' } });
      return;
    }

    const paramIds = parameters.map((p) => p.parameterId);
    const catalogParams = await prisma.testParameter.findMany({
      where: { id: { in: paramIds } },
      include: { referenceRanges: true },
    });
    const paramMap = new Map(catalogParams.map((p) => [p.id, p]));
    const ageYears = computeAgeYears(order.patient.dateOfBirth);

    const amended = await prisma.$transaction(async (tx) => {
      const nextVersion = existing.currentVersion + 1;
      const version = await tx.resultVersion.create({
        data: {
          resultRecordId: existing.id,
          versionNumber: nextVersion,
          changedById: req.user!.id,
          amendmentReason: reason,
        },
      });

      const rows = parameters.map((input) => {
        const def = paramMap.get(input.parameterId);
        const flag =
          def && typeof input.numericValue === 'number'
            ? computeResultFlag(
                input.numericValue,
                { criticalLow: def.criticalLow, criticalHigh: def.criticalHigh, referenceRanges: def.referenceRanges },
                ageYears,
                order.patient.gender
              ).flag
            : 'UNVERIFIED';
        return {
          resultRecordId: existing.id,
          resultVersionId: version.id,
          parameterId: input.parameterId,
          numericValue: input.numericValue ?? null,
          stringValue: input.stringValue ?? null,
          flag,
          notes: input.notes ?? null,
        };
      });

      await tx.resultParameter.createMany({ data: rows });
      return tx.resultRecord.update({
        where: { id: existing.id },
        data: { status: 'AMENDED', currentVersion: nextVersion, updatedAt: new Date() },
      });
    });

    res.json({ success: true, data: amended });
  },

  releaseReport: async (req: Request, res: Response): Promise<void> => {
    const orderId = String(req.params.id);
    if (!hasAnyRole(getUserRoles(req), PATHOLOGIST_ROLES)) {
      res.status(403).json({
        success: false,
        error: { code: 'PATHOLOGIST_REQUIRED', message: 'Only an authorized pathologist may release reports.' },
      });
      return;
    }

    const order = await prisma.labOrder.findUnique({
      where: { id: orderId },
      include: {
        patient: true,
        samples: true,
        results: { include: { parameters: { include: { parameter: true } }, versions: true } },
        reports: true,
      },
    });
    if (!order) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Order not found.' } });
      return;
    }

    const resultRecord = order.results[0];
    const isAmended = resultRecord?.status === 'AMENDED';
    if (order.status !== 'VERIFIED' && !(order.status === 'RELEASED' && isAmended)) {
      res.status(409).json({
        success: false,
        error: {
          code: 'REPORT_IMMUTABLE_OR_NOT_VERIFIED',
          message: `Cannot release report when order is '${order.status}' and result is '${resultRecord?.status ?? 'NONE'}'.`,
        },
      });
      return;
    }

    const existingReport = order.reports[0];
    const nextVersion = existingReport ? existingReport.version + 1 : 1;
    const reportNumber = existingReport?.reportNumber ?? `RPT-${order.orderNumber}`;
    const releasedAt = new Date();
    const lines = (resultRecord?.parameters ?? []).map((p) => ({
      label: p.parameter.name,
      value: p.numericValue !== null ? String(p.numericValue) : p.stringValue ?? '',
      unit: p.parameter.unit,
      flag: p.flag,
    }));

    const { buffer, sha256 } = renderDiagnosticReportPdf({
      reportNumber,
      orderNumber: order.orderNumber,
      patientName: `${order.patient.firstName} ${order.patient.lastName}`,
      mrn: order.patient.mrn,
      ageYears: computeAgeYears(order.patient.dateOfBirth),
      gender: order.patient.gender,
      barcode: order.samples[0]?.barcode ?? null,
      releasedAt: releasedAt.toISOString(),
      verifiedBy: req.user!.name || req.user!.email,
      version: nextVersion,
      isAmended: Boolean(existingReport),
      lines,
    });

    await fs.mkdir(REPORT_STORAGE_DIR, { recursive: true });
    const storageKey = `${reportNumber}-v${nextVersion}.pdf`;
    await fs.writeFile(path.join(REPORT_STORAGE_DIR, storageKey), buffer);

    const saved = await prisma.$transaction(async (tx) => {
      const doc = existingReport
        ? await tx.reportDocument.update({
            where: { id: existingReport.id },
            data: {
              storageKey,
              version: nextVersion,
              isAmended: true,
              checksumSha256: sha256,
              fileSizeBytes: buffer.byteLength,
              releasedAt,
              releasedById: req.user!.id,
            },
          })
        : await tx.reportDocument.create({
            data: {
              reportNumber,
              orderId,
              storageKey,
              version: nextVersion,
              isAmended: false,
              checksumSha256: sha256,
              fileSizeBytes: buffer.byteLength,
              mimeType: 'application/pdf',
              releasedAt,
              releasedById: req.user!.id,
            },
          });

      await tx.reportVersion.create({
        data: {
          reportDocumentId: doc.id,
          versionNumber: nextVersion,
          storageKey,
          checksumSha256: sha256,
          amendmentReason: existingReport ? 'Amended report released' : 'Initial release',
          amendedById: req.user!.id,
        },
      });

      await tx.labOrder.update({ where: { id: orderId }, data: { status: 'RELEASED', updatedAt: releasedAt } });
      await tx.orderStatusHistory.create({
        data: { orderId, status: 'RELEASED', changedById: req.user!.id, reason: `Report ${reportNumber} v${nextVersion} released` },
      });

      return doc;
    });

    res.status(201).json({
      success: true,
      data: saved,
      downloadUrl: `/api/v1/reports/${saved.reportNumber}/download`,
    });
  },

  downloadReport: async (req: Request, res: Response): Promise<void> => {
    const reportNumber = String(req.params.reportNumber);
    const report = await prisma.reportDocument.findUnique({
      where: { reportNumber },
      include: {
        order: {
          include: {
            patient: { include: { appointments: true } },
            prescription: true,
          },
        },
      },
    });

    if (!report) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Report not found.' } });
      return;
    }

    const roles = getUserRoles(req);
    const isStaff = hasAnyRole(roles, LAB_STAFF_ROLES);
    if (!isStaff) {
      const isPatient = roles.includes(ROLES.PATIENT) && report.order.patient.userId === req.user!.id;
      let isTreatingDoctor = false;
      if (roles.includes(ROLES.DOCTOR)) {
        const doc = await prisma.doctor.findUnique({ where: { userId: req.user!.id } });
        if (doc) {
          isTreatingDoctor =
            report.order.prescription?.doctorId === doc.id ||
            report.order.patient.appointments.some((a) => a.doctorId === doc.id);
        }
      }
      if (!isPatient && !isTreatingDoctor) {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN_PHI_ACCESS', message: 'You are not authorized to download this report.' },
        });
        return;
      }
    }

    const safeFile = path.basename(report.storageKey);
    const fileBuffer = await fs.readFile(path.join(REPORT_STORAGE_DIR, safeFile));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${report.reportNumber}.pdf"`);
    res.setHeader('X-Checksum-Sha256', report.checksumSha256);
    res.send(fileBuffer);
  },
};
