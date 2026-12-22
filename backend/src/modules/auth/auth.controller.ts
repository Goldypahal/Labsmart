import crypto from 'node:crypto';
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { ENV } from '../../config/env.js';
import { redisService } from '../../config/redis.js';
import { generateTotpSecret, hashToken, verifyTotpCode } from '../../utils/crypto.js';
import { clearFailedLogins, isLoginLocked, recordFailedLogin } from '../../middleware/rate-limit.js';

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6),
  totpCode: z.string().regex(/^\d{6}$/).optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10).optional(),
});

const mfaEnableSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'A 6-digit authenticator code is required'),
});

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function extractClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function buildTokenPayload(user: any) {
  const roles: string[] = user.userRoles.map((ur: any) => ur.role.name);
  const primaryRole = roles[0] || 'PATIENT';
  const permissions: string[] = Array.from(
    new Set(user.userRoles.flatMap((ur: any) => ur.role.rolePermissions.map((rp: any) => rp.permission.slug)))
  );

  const displayName = user.doctorProfile
    ? `Dr. ${user.doctorProfile.specialization.split(' ')[0]}`
    : user.patientProfile
      ? `${user.patientProfile.firstName} ${user.patientProfile.lastName}`
      : user.staffProfile
        ? user.staffProfile.designation
        : user.email.split('@')[0];

  return {
    roles,
    primaryRole,
    permissions,
    displayName,
    payload: {
      sub: user.id,
      id: user.id,
      email: user.email,
      role: primaryRole,
      roles,
      permissions,
      name: displayName,
    },
  };
}

function setRefreshCookie(res: Response, refreshToken: string) {
  res.cookie('refreshToken', refreshToken, {
    httpOnly: true,
    secure: ENV.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: REFRESH_TTL_MS,
  });
}

const USER_AUTH_INCLUDE = {
  userRoles: {
    include: {
      role: {
        include: {
          rolePermissions: {
            include: { permission: true },
          },
        },
      },
    },
  },
  doctorProfile: true,
  patientProfile: true,
  staffProfile: true,
} as const;

export const authController = {
  login: async (req: Request, res: Response): Promise<void> => {
    const { email, password, totpCode } = loginSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase().trim();
    const clientIp = extractClientIp(req);

    if (await isLoginLocked(normalizedEmail, clientIp)) {
      res.status(429).json({
        success: false,
        error: {
          code: 'ACCOUNT_LOCKED',
          message: 'Too many failed login attempts. Please try again later.',
        },
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: USER_AUTH_INCLUDE,
    });

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      await recordFailedLogin(normalizedEmail, clientIp);
      res.status(401).json({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' },
      });
      return;
    }

    if (user.status !== 'ACTIVE') {
      res.status(403).json({
        success: false,
        error: { code: 'ACCOUNT_SUSPENDED', message: 'Your healthcare account is suspended or pending.' },
      });
      return;
    }

    if (user.isMfaEnabled) {
      if (!totpCode || !user.mfaSecret || !verifyTotpCode(user.mfaSecret, totpCode)) {
        await recordFailedLogin(normalizedEmail, clientIp);
        res.status(401).json({
          success: false,
          error: { code: 'MFA_REQUIRED', message: 'A valid 6-digit MFA code is required.' },
        });
        return;
      }
    }

    await clearFailedLogins(normalizedEmail, clientIp);

    const { roles, primaryRole, permissions, displayName, payload } = buildTokenPayload(user);
    const accessToken = jwt.sign(payload, ENV.JWT_ACCESS_SECRET, { expiresIn: '15m' });
    const familyId = crypto.randomUUID();
    const jti = crypto.randomUUID();
    const refreshToken = jwt.sign({ sub: user.id, jti, familyId }, ENV.JWT_REFRESH_SECRET, { expiresIn: '7d' });

    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      },
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    setRefreshCookie(res, refreshToken);

    res.json({
      success: true,
      token: accessToken,
      data: {
        accessToken,
        refreshToken,
        user: {
          id: user.id,
          email: user.email,
          role: primaryRole,
          roles,
          permissions,
          name: displayName,
          isMfaEnabled: user.isMfaEnabled,
        },
      },
      user: {
        id: user.id,
        email: user.email,
        role: primaryRole,
        roles,
        name: displayName,
        isMfaEnabled: user.isMfaEnabled,
      },
    });
  },

  refresh: async (req: Request, res: Response): Promise<void> => {
    const parsed = refreshSchema.parse(req.body ?? {});
    const rawToken = req.cookies?.refreshToken || parsed.refreshToken;

    if (!rawToken) {
      res.status(401).json({
        success: false,
        error: { code: 'REFRESH_TOKEN_REQUIRED', message: 'Refresh token is required.' },
      });
      return;
    }

    let decoded: any;
    try {
      decoded = jwt.verify(rawToken, ENV.JWT_REFRESH_SECRET);
    } catch {
      res.status(401).json({
        success: false,
        error: { code: 'INVALID_REFRESH_TOKEN', message: 'Invalid or expired refresh token.' },
      });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } });

    if (!stored) {
      res.status(401).json({
        success: false,
        error: { code: 'INVALID_REFRESH_TOKEN', message: 'Refresh token not recognized.' },
      });
      return;
    }

    if (stored.isRevoked) {
      // Reuse detected: revoke the entire token family immediately
      await prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId },
        data: { isRevoked: true },
      });
      res.clearCookie('refreshToken');
      res.status(401).json({
        success: false,
        error: { code: 'TOKEN_REUSE_DETECTED', message: 'Refresh token reuse detected. Please log in again.' },
      });
      return;
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      await prisma.refreshToken.update({ where: { id: stored.id }, data: { isRevoked: true } });
      res.status(401).json({
        success: false,
        error: { code: 'REFRESH_TOKEN_EXPIRED', message: 'Refresh token has expired.' },
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: String(decoded.sub || stored.userId) },
      include: USER_AUTH_INCLUDE,
    });

    if (!user || user.status !== 'ACTIVE') {
      res.status(401).json({
        success: false,
        error: { code: 'ACCOUNT_UNAVAILABLE', message: 'Account is not active.' },
      });
      return;
    }

    const { roles, primaryRole, permissions, displayName, payload } = buildTokenPayload(user);
    const accessToken = jwt.sign(payload, ENV.JWT_ACCESS_SECRET, { expiresIn: '15m' });
    const newRefreshToken = jwt.sign(
      { sub: user.id, jti: crypto.randomUUID(), familyId: stored.familyId },
      ENV.JWT_REFRESH_SECRET,
      { expiresIn: '7d' }
    );

    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.update({
        where: { id: stored.id },
        data: { isRevoked: true },
      });
      await tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(newRefreshToken),
          familyId: stored.familyId,
          expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        },
      });
    });

    setRefreshCookie(res, newRefreshToken);

    res.json({
      success: true,
      token: accessToken,
      data: {
        accessToken,
        refreshToken: newRefreshToken,
        user: {
          id: user.id,
          email: user.email,
          role: primaryRole,
          roles,
          permissions,
          name: displayName,
          isMfaEnabled: user.isMfaEnabled,
        },
      },
    });
  },

  me: async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Not logged in' } });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: {
        patientProfile: true,
        doctorProfile: true,
        staffProfile: true,
      },
    });

    if (!user) {
      res.status(404).json({ success: false, error: { code: 'USER_NOT_FOUND', message: 'User not found' } });
      return;
    }

    res.json({
      success: true,
      data: {
        id: user.id,
        email: user.email,
        role: req.user.role,
        roles: req.user.roles,
        permissions: req.user.permissions,
        isMfaEnabled: user.isMfaEnabled,
        patientProfile: user.patientProfile,
        doctorProfile: user.doctorProfile,
        staffProfile: user.staffProfile,
      },
    });
  },

  logout: async (req: Request, res: Response): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      await redisService.set(`blacklist:${token}`, '1', 900);
    }

    const rawRefresh = req.cookies?.refreshToken || req.body?.refreshToken;
    if (typeof rawRefresh === 'string' && rawRefresh.length > 0) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(rawRefresh) },
        data: { isRevoked: true },
      });
    }

    res.clearCookie('refreshToken');
    res.json({ success: true, message: 'Logged out successfully.' });
  },

  setupMfa: async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } });
      return;
    }

    const secret = generateTotpSecret();
    await prisma.user.update({
      where: { id: req.user.id },
      data: { mfaSecret: secret, isMfaEnabled: false },
    });

    const issuer = encodeURIComponent('LabSmart');
    const account = encodeURIComponent(req.user.email);
    res.json({
      success: true,
      data: {
        secret,
        otpauthUrl: `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}`,
      },
    });
  },

  enableMfa: async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } });
      return;
    }

    const { code } = mfaEnableSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user?.mfaSecret || !verifyTotpCode(user.mfaSecret, code)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_MFA_CODE', message: 'The provided authenticator code is invalid.' },
      });
      return;
    }

    await prisma.user.update({
      where: { id: req.user.id },
      data: { isMfaEnabled: true },
    });

    res.json({ success: true, data: { isMfaEnabled: true } });
  },
};
