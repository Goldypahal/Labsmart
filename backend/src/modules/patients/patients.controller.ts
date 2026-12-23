import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { hasAnyRole, LAB_STAFF_ROLES, ROLES } from '../../config/permissions.js';

const patientIdParamSchema = z.object({
  id: z.string().trim().min(1),
});

const createPatientSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).optional(),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  dateOfBirth: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid dateOfBirth'),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']),
  phoneNumber: z.string().trim().min(7).max(20).optional(),
  bloodGroup: z.string().trim().max(10).optional(),
  address: z.string().trim().max(300).optional(),
});

function getUserRoles(req: Request): string[] {
  return req.user?.roles?.length ? req.user.roles : req.user?.role ? [req.user.role] : [];
}

export const patientsController = {
  create: async (req: Request, res: Response): Promise<void> => {
    const input = createPatientSchema.parse(req.body);
    const email = input.email.toLowerCase();

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      res.status(409).json({
        success: false,
        error: { code: 'EMAIL_EXISTS', message: 'A user with this email already exists.' },
      });
      return;
    }

    const patientRole = await prisma.role.upsert({
      where: { name: ROLES.PATIENT },
      update: {},
      create: { name: ROLES.PATIENT, description: 'Registered healthcare consumer' },
    });

    const rawPassword = input.password || crypto.randomBytes(16).toString('base64url');
    const passwordHash = await bcrypt.hash(rawPassword, 12);
    const mrn = `MRN-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const created = await prisma.user.create({
      data: {
        email,
        passwordHash,
        phoneNumber: input.phoneNumber ?? null,
        userRoles: { create: [{ roleId: patientRole.id }] },
        patientProfile: {
          create: {
            mrn,
            firstName: input.firstName,
            lastName: input.lastName,
            dateOfBirth: new Date(input.dateOfBirth),
            gender: input.gender,
            bloodGroup: input.bloodGroup ?? null,
            address: input.address ?? null,
            allergies: [],
            chronicConditions: [],
          },
        },
      },
      include: { patientProfile: true },
    });

    res.status(201).json({
      success: true,
      data: {
        id: created.patientProfile!.id,
        userId: created.id,
        mrn: created.patientProfile!.mrn,
        email: created.email,
        firstName: created.patientProfile!.firstName,
        lastName: created.patientProfile!.lastName,
        gender: created.patientProfile!.gender,
        dateOfBirth: created.patientProfile!.dateOfBirth,
      },
    });
  },

  list: async (req: Request, res: Response): Promise<void> => {
    const roles = getUserRoles(req);
    const isStaff = hasAnyRole(roles, [...LAB_STAFF_ROLES, ROLES.HOSPITAL_ADMIN]);
    let whereClause: any = {};

    if (!isStaff) {
      if (roles.includes(ROLES.DOCTOR)) {
        const doctor = await prisma.doctor.findUnique({ where: { userId: req.user!.id } });
        if (!doctor) {
          res.json([]);
          return;
        }
        // Scope doctors strictly to patients they referred or treat
        whereClause = {
          OR: [
            { prescriptions: { some: { doctorId: doctor.id } } },
            { appointments: { some: { doctorId: doctor.id } } },
          ],
        };
      } else {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN_ROLE', message: 'Access denied: insufficient role privileges.' },
        });
        return;
      }
    }

    const patients = await prisma.patient.findMany({
      where: whereClause,
      include: {
        user: { select: { email: true, phoneNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const formatted = patients.map((p) => {
      const birthYear = p.dateOfBirth.getFullYear();
      const currentYear = new Date().getFullYear();
      const calculatedAge = currentYear - birthYear;
      const fullName = `${p.firstName} ${p.lastName}`.trim();

      return {
        id: p.id,
        numericId: p.mrn,
        name: fullName,
        firstName: p.firstName,
        lastName: p.lastName,
        age: calculatedAge,
        gender: p.gender,
        bloodGroup: p.bloodGroup,
        phone: p.user?.phoneNumber || null,
        email: p.user?.email || null,
        mrn: p.mrn,
        abhaId: p.abhaId,
        allergies: p.allergies,
        chronicConditions: p.chronicConditions,
        address: p.address,
        createdAt: p.createdAt,
      };
    });

    res.json(formatted);
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const { id } = patientIdParamSchema.parse(req.params);
    const roles = getUserRoles(req);

    const patient = await prisma.patient.findFirst({
      where: {
        OR: [{ id }, { mrn: id }, { userId: id }],
      },
      include: {
        user: { select: { email: true, phoneNumber: true } },
        prescriptions: { include: { items: true } },
        appointments: true,
        labOrders: { include: { items: { include: { testCatalog: true } } } },
      },
    });

    if (!patient) {
      res.status(404).json({
        success: false,
        error: { code: 'PATIENT_NOT_FOUND', message: 'Patient record not found.' },
      });
      return;
    }

    const isStaff = hasAnyRole(roles, [...LAB_STAFF_ROLES, ROLES.HOSPITAL_ADMIN]);
    if (!isStaff) {
      const isOwner = roles.includes(ROLES.PATIENT) && patient.userId === req.user!.id;
      let isTreatingDoctor = false;

      if (roles.includes(ROLES.DOCTOR)) {
        const doctor = await prisma.doctor.findUnique({ where: { userId: req.user!.id } });
        if (doctor) {
          const hasRx = patient.prescriptions?.some((rx) => rx.doctorId === doctor.id) ?? false;
          const hasAppt = patient.appointments?.some((a) => a.doctorId === doctor.id) ?? false;
          isTreatingDoctor = hasRx || hasAppt;
        }
      }

      if (!isOwner && !isTreatingDoctor) {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN_PHI_ACCESS', message: 'You are not authorized to view this patient record.' },
        });
        return;
      }
    }

    res.json({
      success: true,
      data: patient,
    });
  },
};
