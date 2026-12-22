import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';

const submitReviewSchema = z.object({
  doctorId: z.string().trim().min(1).optional(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().min(5).max(1000),
});

const moderateReviewSchema = z.object({
  status: z.enum(['PUBLISHED', 'REJECTED']),
});

export const reviewsController = {
  list: async (_req: Request, res: Response): Promise<void> => {
    const reviews = await prisma.review.findMany({
      where: { status: 'PUBLISHED' },
      include: {
        patient: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (reviews.length === 0) {
      res.json({
        success: true,
        averageRating: null,
        reviewCount: 0,
        reviews: [],
      });
      return;
    }

    const totalScore = reviews.reduce((sum, r) => sum + r.rating, 0);
    const averageRating = Number((totalScore / reviews.length).toFixed(1));

    const formatted = reviews.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      verified: r.verified === true,
      authorDisplayName: r.verified ? `${r.patient.firstName} ${r.patient.lastName[0]}.` : 'Verified Patient',
      createdAt: r.createdAt.toISOString(),
      source: 'Post-Consultation Survey',
    }));

    res.json({
      success: true,
      averageRating,
      reviewCount: reviews.length,
      reviews: formatted,
    });
  },

  submit: async (req: Request, res: Response): Promise<void> => {
    const { doctorId, rating, comment } = submitReviewSchema.parse(req.body);

    const patient = await prisma.patient.findUnique({
      where: { userId: req.user?.id },
    });

    if (!patient) {
      res.status(403).json({
        success: false,
        error: { code: 'PATIENT_PROFILE_REQUIRED', message: 'Only registered patients can submit clinical feedback.' },
      });
      return;
    }

    let isVerifiedInteraction = false;
    if (doctorId) {
      const [appointment, prescription] = await Promise.all([
        prisma.appointment.findFirst({ where: { patientId: patient.id, doctorId } }),
        prisma.prescription.findFirst({ where: { patientId: patient.id, doctorId } }),
      ]);
      if (!appointment && !prescription) {
        res.status(403).json({
          success: false,
          error: {
            code: 'NO_DOCTOR_INTERACTION',
            message: 'You can only review a doctor you have consulted or received a prescription from.',
          },
        });
        return;
      }
      isVerifiedInteraction = true;
    } else {
      const order = await prisma.labOrder.findFirst({ where: { patientId: patient.id } });
      isVerifiedInteraction = Boolean(order);
    }

    // Never auto-publish: all reviews start in PENDING_MODERATION
    const newReview = await prisma.review.create({
      data: {
        patientId: patient.id,
        doctorId: doctorId || null,
        rating,
        comment,
        verified: isVerifiedInteraction,
        status: 'PENDING_MODERATION',
      },
    });

    res.status(201).json({
      success: true,
      data: newReview,
    });
  },

  moderate: async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const { status } = moderateReviewSchema.parse(req.body);

    const existing = await prisma.review.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Review not found.' } });
      return;
    }

    const updated = await prisma.review.update({
      where: { id },
      data: {
        status,
        moderatedAt: new Date(),
        moderatedById: req.user?.id || null,
      },
    });

    res.json({ success: true, data: updated });
  },
};
