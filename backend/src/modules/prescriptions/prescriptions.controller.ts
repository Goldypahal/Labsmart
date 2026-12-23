import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { hasAnyRole, LAB_STAFF_ROLES, ROLES } from '../../config/permissions.js';
import { nextOrderNumber } from '../../utils/order-number.js';

const EDITABLE_ORDER_STATUSES = new Set(['ORDERED', 'SCHEDULED']);

const createPrescriptionSchema = z.object({
  patientId: z.string().trim().min(1),
  tests: z.array(z.string().trim().min(1)).min(1).max(30),
  priority: z.enum(['ROUTINE', 'URGENT', 'STAT']).optional().default('ROUTINE'),
  notes: z.string().trim().max(2000).optional(),
});

const updatePrescriptionSchema = z.object({
  tests: z.array(z.string().trim().min(1)).min(1).max(30),
  notes: z.string().trim().max(2000).optional(),
});

function getUserRoles(req: Request): string[] {
  if (req.user?.roles?.length) {
    return req.user.roles;
  }
  return req.user?.role ? [req.user.role] : [];
}

async function resolveTestItems(tx: any, tests: string[]) {
  const catalogEntries = await tx.testCatalog.findMany({
    where: {
      isActive: true,
      OR: [
        { name: { in: tests } },
        { code: { in: tests } },
      ],
    },
  });

  const byKey = new Map<string, { id: string; basePrice: number }>();
  for (const entry of catalogEntries) {
    byKey.set(String(entry.name).toLowerCase(), { id: entry.id, basePrice: Number(entry.basePrice) });
    byKey.set(String(entry.code).toLowerCase(), { id: entry.id, basePrice: Number(entry.basePrice) });
  }

  let totalAmount = 0;
  const unknownTests: string[] = [];
  const prescriptionItems: Array<{ testName: string; testCatalogId: string }> = [];
  const orderItems: Array<{ testCatalogId: string; price: number }> = [];

  for (const testName of tests) {
    const match = byKey.get(testName.toLowerCase());
    if (!match) {
      unknownTests.push(testName);
      continue;
    }
    totalAmount += match.basePrice;
    prescriptionItems.push({ testName, testCatalogId: match.id });
    orderItems.push({ testCatalogId: match.id, price: match.basePrice });
  }

  return { prescriptionItems, orderItems, totalAmount, unknownTests };
}

export const prescriptionsController = {
  create: async (req: Request, res: Response): Promise<void> => {
    const { patientId, tests, priority, notes } = createPrescriptionSchema.parse(req.body);

    const doctor = await prisma.doctor.findUnique({
      where: { userId: req.user!.id },
    });

    if (!doctor) {
      res.status(403).json({
        success: false,
        error: { code: 'DOCTOR_PROFILE_REQUIRED', message: 'You must have a doctor profile to prescribe tests.' },
      });
      return;
    }

    const patient = await prisma.patient.findFirst({
      where: {
        OR: [
          { id: patientId },
          { mrn: patientId },
          { userId: patientId },
        ],
      },
    });

    if (!patient) {
      res.status(400).json({
        success: false,
        error: { code: 'PATIENT_NOT_FOUND', message: 'A valid patient profile was not found.' },
      });
      return;
    }

    const facility = await prisma.facility.findFirst();
    if (!facility) {
      res.status(400).json({
        success: false,
        error: { code: 'FACILITY_NOT_CONFIGURED', message: 'No laboratory facility is configured.' },
      });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const { prescriptionItems, orderItems, totalAmount, unknownTests } = await resolveTestItems(tx, tests);
      if (unknownTests.length > 0) {
        return { unknownTests };
      }

      const orderNumber = await nextOrderNumber(tx);

      const newPrescription = await tx.prescription.create({
        data: {
          doctorId: doctor.id,
          patientId: patient.id,
          notes,
          status: 'PENDING',
          items: {
            create: prescriptionItems,
          },
        },
        include: { items: true },
      });

      const newOrder = await tx.labOrder.create({
        data: {
          orderNumber,
          patientId: patient.id,
          prescriptionId: newPrescription.id,
          facilityId: facility.id,
          status: 'ORDERED',
          priority,
          totalAmount,
          items: { create: orderItems },
          statusHistory: {
            create: {
              status: 'ORDERED',
              changedById: req.user!.id,
              reason: 'Requisition submitted by clinician',
            },
          },
        },
      });

      return { prescription: newPrescription, order: newOrder, unknownTests: [] as string[] };
    });

    if ('unknownTests' in result && result.unknownTests.length > 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'UNKNOWN_TEST',
          message: `Unknown or inactive test(s): ${result.unknownTests.join(', ')}`,
          unknownTests: result.unknownTests,
        },
      });
      return;
    }

    const { prescription, order } = result as { prescription: any; order: any };

    res.status(201).json({
      success: true,
      id: prescription.id,
      doctorId: prescription.doctorId,
      patientId: prescription.patientId,
      patientName: `${patient.firstName} ${patient.lastName}`,
      tests,
      status: prescription.status,
      orderNumber: order.orderNumber,
      orderStatus: order.status,
      totalAmount: Number(order.totalAmount),
      createdAt: prescription.createdAt.toISOString(),
      updatedAt: prescription.updatedAt.toISOString(),
      data: { prescription, order },
    });
  },

  list: async (req: Request, res: Response): Promise<void> => {
    const userRoles = getUserRoles(req);
    let whereClause: any = {};

    if (!hasAnyRole(userRoles, LAB_STAFF_ROLES)) {
      const isDoctor = userRoles.includes(ROLES.DOCTOR);
      const isPatient = userRoles.includes(ROLES.PATIENT);

      if (!isDoctor && !isPatient) {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN_ROLE', message: 'Access denied: insufficient role privileges.' },
        });
        return;
      }

      const orConditions: any[] = [];
      if (isDoctor) {
        const doctor = await prisma.doctor.findUnique({ where: { userId: req.user!.id } });
        if (doctor) {
          orConditions.push({ doctorId: doctor.id });
        }
      }
      if (isPatient) {
        const patient = await prisma.patient.findUnique({ where: { userId: req.user!.id } });
        if (patient) {
          orConditions.push({ patientId: patient.id });
        }
      }

      if (orConditions.length === 0) {
        res.json([]);
        return;
      }

      whereClause = orConditions.length === 1 ? orConditions[0] : { OR: orConditions };
    }

    const prescriptions = await prisma.prescription.findMany({
      where: whereClause,
      include: {
        items: true,
        patient: true,
        doctor: { include: { user: true } },
        labOrders: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    const formatted = prescriptions.map((p) => ({
      id: p.id,
      doctorId: p.doctorId,
      patientId: p.patientId,
      patientName: `${p.patient.firstName} ${p.patient.lastName}`,
      doctorName: `Dr. ${p.doctor.specialization.split(' ')[0]}`,
      tests: p.items.map((i) => i.testName),
      status: p.status,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }));

    res.json(formatted);
  },

  update: async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const { tests, notes } = updatePrescriptionSchema.parse(req.body);

    const prescription = await prisma.prescription.findUnique({
      where: { id },
      include: {
        items: true,
        labOrders: {
          include: { samples: true },
        },
      },
    });

    if (!prescription) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Prescription not found' } });
      return;
    }

    const userRoles = getUserRoles(req);
    const isSuperAdmin = userRoles.includes(ROLES.SUPER_ADMIN);

    if (!isSuperAdmin) {
      const doctor = await prisma.doctor.findUnique({
        where: { userId: req.user!.id },
      });
      if (!doctor || doctor.id !== prescription.doctorId) {
        res.status(403).json({
          success: false,
          error: {
            code: 'FORBIDDEN_PRESCRIPTION_OWNER',
            message: 'Only the prescribing doctor or a super admin may update this prescription.',
          },
        });
        return;
      }
    }

    for (const order of prescription.labOrders) {
      if (!EDITABLE_ORDER_STATUSES.has(order.status)) {
        res.status(409).json({
          success: false,
          error: {
            code: 'SAMPLE_ALREADY_COLLECTED',
            message: `Cannot modify prescription after the linked order has progressed to '${order.status}'.`,
          },
        });
        return;
      }
      if (order.samples?.some((s) => s.status !== 'CREATED')) {
        res.status(409).json({
          success: false,
          error: {
            code: 'SAMPLE_ALREADY_COLLECTED',
            message: 'Cannot modify prescription after a sample has been collected.',
          },
        });
        return;
      }
    }

    const updatedAt = new Date();
    const outcome = await prisma.$transaction(async (tx) => {
      const resolved = await resolveTestItems(tx, tests);
      if (resolved.unknownTests.length > 0) {
        return { unknownTests: resolved.unknownTests };
      }

      await tx.prescriptionItem.deleteMany({ where: { prescriptionId: id } });
      await tx.prescriptionItem.createMany({
        data: resolved.prescriptionItems.map((item) => ({
          prescriptionId: id,
          testName: item.testName,
          testCatalogId: item.testCatalogId,
        })),
      });

      await tx.prescription.update({
        where: { id },
        data: {
          updatedAt,
          ...(notes !== undefined ? { notes } : {}),
        },
      });

      for (const order of prescription.labOrders) {
        await tx.labOrderItem.deleteMany({ where: { orderId: order.id } });
        await tx.labOrderItem.createMany({
          data: resolved.orderItems.map((item) => ({
            orderId: order.id,
            testCatalogId: item.testCatalogId,
            price: item.price,
          })),
        });
        await tx.labOrder.update({
          where: { id: order.id },
          data: {
            totalAmount: resolved.totalAmount,
            updatedAt,
          },
        });
      }

      return { unknownTests: [] as string[], totalAmount: resolved.totalAmount };
    });

    if (outcome.unknownTests.length > 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'UNKNOWN_TEST',
          message: `Unknown or inactive test(s): ${outcome.unknownTests.join(', ')}`,
          unknownTests: outcome.unknownTests,
        },
      });
      return;
    }

    res.json({
      success: true,
      id,
      tests,
      totalAmount: outcome.totalAmount,
      updatedAt: updatedAt.toISOString(),
    });
  },
};
