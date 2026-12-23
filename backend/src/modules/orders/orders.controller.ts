import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { hasAnyRole, LAB_STAFF_ROLES, ROLES } from '../../config/permissions.js';
import { nextOrderNumber } from '../../utils/order-number.js';

const createOrderSchema = z.object({
  patientId: z.string().trim().min(1),
  tests: z.array(z.string().trim().min(1)).min(1).max(30),
  priority: z.enum(['ROUTINE', 'URGENT', 'STAT']).optional().default('ROUTINE'),
});
// Order Lifecycle State Machine: Valid Next States Map
export const OrderStatus = {
  ORDERED: 'ORDERED',
  SCHEDULED: 'SCHEDULED',
  COLLECTED: 'COLLECTED',
  RECEIVED: 'RECEIVED',
  PROCESSING: 'PROCESSING',
  RESULT_ENTERED: 'RESULT_ENTERED',
  VALIDATED: 'VALIDATED',
  VERIFIED: 'VERIFIED',
  RELEASED: 'RELEASED',
  CANCELLED: 'CANCELLED',
} as const;

export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

const ALLOWED_ORDER_TRANSITIONS: Record<string, string[]> = {
  [OrderStatus.ORDERED]: [OrderStatus.SCHEDULED, OrderStatus.COLLECTED, OrderStatus.RECEIVED, OrderStatus.CANCELLED],
  [OrderStatus.SCHEDULED]: [OrderStatus.COLLECTED, OrderStatus.CANCELLED],
  [OrderStatus.COLLECTED]: [OrderStatus.RECEIVED, OrderStatus.CANCELLED],
  [OrderStatus.RECEIVED]: [OrderStatus.PROCESSING, OrderStatus.CANCELLED],
  [OrderStatus.PROCESSING]: [OrderStatus.RESULT_ENTERED, OrderStatus.CANCELLED],
  [OrderStatus.RESULT_ENTERED]: [OrderStatus.VALIDATED, OrderStatus.CANCELLED],
  [OrderStatus.VALIDATED]: [OrderStatus.VERIFIED, OrderStatus.CANCELLED],
  [OrderStatus.VERIFIED]: [OrderStatus.RELEASED],
  [OrderStatus.RELEASED]: [], // Terminal state
  [OrderStatus.CANCELLED]: [],
};

const updateStatusSchema = z.object({
  status: z.enum([
    'ORDERED',
    'SCHEDULED',
    'COLLECTED',
    'RECEIVED',
    'PROCESSING',
    'RESULT_ENTERED',
    'VALIDATED',
    'VERIFIED',
    'RELEASED',
    'CANCELLED',
  ]),
  reason: z.string().optional(),
});

export const ordersController = {
  create: async (req: Request, res: Response): Promise<void> => {
    const { patientId, tests, priority } = createOrderSchema.parse(req.body);

    const patient = await prisma.patient.findFirst({
      where: { OR: [{ id: patientId }, { mrn: patientId }, { userId: patientId }] },
    });
    if (!patient) {
      res.status(400).json({ success: false, error: { code: 'PATIENT_NOT_FOUND', message: 'Valid patient not found.' } });
      return;
    }

    const facility = await prisma.facility.findFirst();
    if (!facility) {
      res.status(400).json({ success: false, error: { code: 'FACILITY_NOT_CONFIGURED', message: 'No facility configured.' } });
      return;
    }

    const catalog = await prisma.testCatalog.findMany({
      where: { isActive: true, OR: [{ id: { in: tests } }, { code: { in: tests } }, { name: { in: tests } }] },
    });
    const byKey = new Map<string, any>();
    for (const c of catalog) {
      byKey.set(c.id.toLowerCase(), c);
      byKey.set(c.code.toLowerCase(), c);
      byKey.set(c.name.toLowerCase(), c);
    }

    const missing: string[] = [];
    const items: Array<{ testCatalogId: string; price: number }> = [];
    let totalAmount = 0;
    for (const t of tests) {
      const m = byKey.get(t.toLowerCase());
      if (!m) {
        missing.push(t);
        continue;
      }
      totalAmount += Number(m.basePrice);
      items.push({ testCatalogId: m.id, price: Number(m.basePrice) });
    }
    if (missing.length > 0) {
      res.status(400).json({
        success: false,
        error: { code: 'UNKNOWN_TEST', message: `Unknown or inactive test(s): ${missing.join(', ')}`, unknownTests: missing },
      });
      return;
    }

    const created = await prisma.$transaction(async (tx) => {
      const orderNumber = await nextOrderNumber(tx);
      return tx.labOrder.create({
        data: {
          orderNumber,
          patientId: patient.id,
          facilityId: facility.id,
          status: 'ORDERED',
          priority,
          totalAmount,
          items: { create: items },
          statusHistory: {
            create: { status: 'ORDERED', changedById: req.user!.id, reason: 'Order created at laboratory intake' },
          },
        },
        include: { items: { include: { testCatalog: true } }, patient: true },
      });
    });

    res.status(201).json({ success: true, data: created });
  },

  list: async (req: Request, res: Response): Promise<void> => {
    const roles = req.user?.roles?.length ? req.user.roles : req.user?.role ? [req.user.role] : [];
    const isStaff = hasAnyRole(roles, LAB_STAFF_ROLES);
    let whereClause: any = {};

    if (!isStaff) {
      const orConditions: any[] = [];
      if (roles.includes(ROLES.DOCTOR)) {
        const doctor = await prisma.doctor.findUnique({ where: { userId: req.user!.id } });
        if (doctor) {
          orConditions.push({ prescription: { doctorId: doctor.id } });
          orConditions.push({ patient: { appointments: { some: { doctorId: doctor.id } } } });
        }
      }
      if (roles.includes(ROLES.PATIENT)) {
        const patient = await prisma.patient.findUnique({ where: { userId: req.user!.id } });
        if (patient) {
          orConditions.push({ patientId: patient.id });
        }
      }
      if (!roles.includes(ROLES.DOCTOR) && !roles.includes(ROLES.PATIENT)) {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN_ROLE', message: 'Access denied: insufficient role privileges.' },
        });
        return;
      }
      if (orConditions.length === 0) {
        res.json([]);
        return;
      }
      whereClause = orConditions.length === 1 ? orConditions[0] : { OR: orConditions };
    }

    const orders = await prisma.labOrder.findMany({
      where: whereClause,
      include: {
        patient: true,
        prescription: { include: { items: true } },
        items: { include: { testCatalog: { include: { parameters: true } } } },
        results: { include: { parameters: { include: { parameter: true } }, versions: true } },
        reports: true,
        samples: true,
        statusHistory: { orderBy: { timestamp: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const formatted = orders.map((o) => {
      const tests =
        o.items.length > 0
          ? o.items.map((i) => i.testCatalog.name)
          : o.prescription?.items.map((i) => i.testName) || [];
      const testCodes = o.items.map((i) => i.testCatalog.code);
      const latestResult = o.results?.[0];
      const currentVersion = latestResult?.versions?.find((v) => v.versionNumber === latestResult.currentVersion);
      const currentParams = (latestResult?.parameters || []).filter((p) =>
        currentVersion ? p.resultVersionId === currentVersion.id : true
      );

      const reportNumber = o.reports[0]?.reportNumber || null;
      const reportUrl = reportNumber ? `/api/v1/reports/${reportNumber}/download` : null;

      return {
        id: o.id,
        orderNumber: o.orderNumber,
        prescriptionId: o.prescriptionId,
        patientId: o.patientId,
        patientName: `${o.patient.firstName} ${o.patient.lastName}`,
        age: new Date().getFullYear() - o.patient.dateOfBirth.getFullYear(),
        gender: o.patient.gender,
        tests,
        testCodes,
        testCode: testCodes[0] || null,
        items: o.items.map((i) => ({
          testCatalogId: i.testCatalogId,
          code: i.testCatalog.code,
          name: i.testCatalog.name,
          specimenType: i.testCatalog.specimenType,
          parameters: (i.testCatalog.parameters || []).map((p) => ({
            id: p.id,
            name: p.name,
            unit: p.unit,
          })),
        })),
        samples: o.samples.map((s) => ({
          id: s.id,
          barcode: s.barcode,
          status: s.status,
          specimenType: s.specimenType,
          rejectionReason: s.rejectionReason,
        })),
        results: currentParams.map((p) => ({
          parameterId: p.parameterId,
          parameter: p.parameter?.name || p.parameterId,
          value: p.numericValue !== null ? p.numericValue : p.stringValue,
          unit: p.parameter?.unit || '',
          status: p.flag,
        })),
        status: o.status === 'RELEASED' ? 'UPLOADED' : o.status,
        internalStatus: o.status,
        priority: o.priority,
        totalAmount: Number(o.totalAmount),
        isPaid: o.isPaid,
        reportNumber,
        reportUrl,
        createdAt: o.createdAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
      };
    });

    res.json(formatted);
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const roles = req.user?.roles?.length ? req.user.roles : req.user?.role ? [req.user.role] : [];

    const order = await prisma.labOrder.findFirst({
      where: {
        OR: [{ id }, { orderNumber: id }],
      },
      include: {
        patient: { include: { appointments: true } },
        prescription: { include: { items: true } },
        items: { include: { testCatalog: true } },
        results: { include: { parameters: true } },
        reports: true,
        samples: { include: { events: true } },
        statusHistory: { orderBy: { timestamp: 'asc' } },
      },
    });

    if (!order) {
      res.status(404).json({ success: false, error: { message: 'Lab order not found' } });
      return;
    }

    const isStaff = hasAnyRole(roles, LAB_STAFF_ROLES);
    if (!isStaff) {
      const isPatientOwner = roles.includes(ROLES.PATIENT) && order.patient?.userId === req.user!.id;
      let isTreatingDoctor = false;
      if (roles.includes(ROLES.DOCTOR)) {
        const doctor = await prisma.doctor.findUnique({ where: { userId: req.user!.id } });
        if (doctor) {
          const orderedByDoc = order.prescription?.doctorId === doctor.id;
          const treatedByDoc = order.patient?.appointments?.some((a) => a.doctorId === doctor.id) ?? false;
          isTreatingDoctor = orderedByDoc || treatedByDoc;
        }
      }

      if (!isPatientOwner && !isTreatingDoctor) {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN_PHI_ACCESS', message: 'You are not authorized to view this lab order.' },
        });
        return;
      }
    }

    res.json({ success: true, data: order });
  },

  updateStatus: async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const { status: targetStatus, reason } = updateStatusSchema.parse(req.body);

    const order = await prisma.labOrder.findUnique({ where: { id } });
    if (!order) {
      res.status(404).json({ success: false, error: { message: 'Order not found' } });
      return;
    }

    // Authorization and release must go through the pathologist workflow (T-039/T-040),
    // never through this generic endpoint (M0 safety fix).
    if (targetStatus === OrderStatus.VERIFIED || targetStatus === OrderStatus.RELEASED) {
      res.status(403).json({
        success: false,
        error: {
          code: 'RELEASE_DISABLED',
          message: 'Report authorization and release are disabled until the pathologist workflow is available.',
        },
      });
      return;
    }

    const allowedNext = ALLOWED_ORDER_TRANSITIONS[order.status] || [];
    if (!allowedNext.includes(targetStatus)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_STATE_TRANSITION',
          message: `Cannot transition order status from '${order.status}' to '${targetStatus}'.`,
          allowedNextStates: allowedNext,
        },
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const o = await tx.labOrder.update({
        where: { id },
        data: {
          status: targetStatus,
          updatedAt: new Date(),
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: id,
          status: targetStatus,
          changedById: req.user?.id || 'SYSTEM',
          reason,
        },
      });

      return o;
    });

    res.json({ success: true, data: updated });
  },
};
