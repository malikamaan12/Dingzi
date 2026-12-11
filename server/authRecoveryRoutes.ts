import type { Express } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './db';
import { storage } from './storage';
import bcrypt from './passwords';
import { isAuthenticated } from './localAuth';
import { rateLimit } from './httpSecurity';
import { platformSettings, sessions, users } from '@shared/schema';
import { getEmailTransportStatus, sendTransactionalEmail } from './emailService';
import {
  activateUserTotp,
  buildTotpOtpAuthUri,
  disableUserTotp,
  generateTotpSecret,
  getUserTotpState,
  saveUserTotpPending,
  verifyTotpCode,
} from './totpSecurity';
import { resolvePlatformConfig } from '@shared/venueConfig';

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const resetKey = (tokenHash: string) => `pw_reset:${tokenHash}`;

export function mountAuthRecoveryRoutes(app: Express) {
  // 1. Self-Service Forgot Password (always responds 200 to prevent account enumeration)
  app.post(
    '/api/auth/forgot-password',
    rateLimit(10, 15 * 60 * 1000, req => `fp-ip:${req.ip || 'unknown'}`),
    rateLimit(5, 15 * 60 * 1000, req => `fp-em:${String(req.body?.email || '').trim().toLowerCase().slice(0, 200)}`),
    async (req, res, next) => {
      try {
        const { email } = z
          .object({ email: z.string().trim().email().max(254) })
          .strict()
          .parse(req.body);

        const emailStatus = getEmailTransportStatus();
        const user = await storage.getUserByEmail(email.toLowerCase());
        if (user && user.accountStatus === 'active' && ['admin', 'super_admin'].includes(user.role)) {
          const rawToken = randomBytes(32).toString('base64url');
          const tokenHash = createHash('sha256').update(rawToken).digest('hex');
          const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS).toISOString();

          await db.insert(platformSettings).values({
            key: resetKey(tokenHash),
            value: { userId: user.id, email: user.email, expiresAt },
            updatedAt: new Date(),
          });

          const [cfgRow] = await db
            .select()
            .from(platformSettings)
            .where(eq(platformSettings.key, 'platform_config_v1'));
          const platformCfg = resolvePlatformConfig(cfgRow?.value as any);
          const origin = `${req.protocol}://${req.get('host')}`;
          const resetUrl = `${origin}/login?resetToken=${encodeURIComponent(rawToken)}`;

          await sendTransactionalEmail({
            to: user.email,
            subject: `${platformCfg.defaultSenderName} · Reset Your Password`,
            text: `Reset your ${platformCfg.defaultSenderName} staff password within 30 minutes:\n\n${resetUrl}\n\nIf you did not request this, ignore this email.`,
            html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#17132E"><h2 style="margin:0 0 12px">${platformCfg.defaultSenderName} Password Reset</h2><p style="font-size:14px;line-height:1.6;color:#57507A">Click the button below to choose a new password. This link expires in 30 minutes.</p><p style="margin:24px 0"><a href="${resetUrl}" style="display:inline-block;background:#6236FF;color:#FFFFFF;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:12px">Reset Password</a></p><p style="font-size:12px;color:#57507A">If you did not request this reset, you can safely ignore this message.</p></div>`,
          });
        }

        res.json({
          ok: true,
          emailConfigured: emailStatus.configured,
          message: emailStatus.configured
            ? 'If an active staff account exists for that email, a password reset link has been sent (valid for 30 minutes).'
            : 'Password reset link generated, but no outbound email provider (RESEND_API_KEY / POSTMARK_SERVER_TOKEN / EMAIL_WEBHOOK_URL) is configured yet. Ask your platform administrator to reset your password or add an email API key.',
        });
      } catch (e) {
        next(e);
      }
    },
  );

  // 2. Complete Password Reset using single-use token
  app.post(
    '/api/auth/reset-password',
    rateLimit(15, 15 * 60 * 1000, req => `rp-ip:${req.ip || 'unknown'}`),
    async (req, res, next) => {
      try {
        const body = z
          .object({
            token: z.string().trim().min(20).max(200),
            newPassword: z.string().min(10, 'Password must be at least 10 characters').max(72),
          })
          .strict()
          .parse(req.body);

        const tokenHash = createHash('sha256').update(body.token).digest('hex');
        const [row] = await db
          .select()
          .from(platformSettings)
          .where(eq(platformSettings.key, resetKey(tokenHash)));
        const payload = row?.value as { userId?: string; expiresAt?: string } | undefined;

        if (!row || !payload?.userId || !payload.expiresAt || Date.parse(payload.expiresAt) < Date.now()) {
          if (row) await db.delete(platformSettings).where(eq(platformSettings.key, resetKey(tokenHash)));
          return res.status(400).json({ message: 'Reset link is invalid or has expired. Request a new one.' });
        }

        const hashedPassword = await bcrypt.hash(body.newPassword, 10);
        await db.transaction(async tx => {
          await tx
            .update(users)
            .set({ password: hashedPassword, updatedAt: new Date() })
            .where(eq(users.id, payload.userId!));
          await tx.delete(platformSettings).where(eq(platformSettings.key, resetKey(tokenHash)));
          await tx.delete(sessions).where(sql`(${sessions.sess}->>'userId') = ${payload.userId!}`);
        });

        res.json({ ok: true, message: 'Password updated. All previous sessions have been signed out.' });
      } catch (e) {
        next(e);
      }
    },
  );

  // 3. TOTP 2FA Management (Google Authenticator / 1Password / Authy)
  app.get('/api/auth/mfa/status', isAuthenticated, async (req: any, res, next) => {
    try {
      const state = await getUserTotpState(req.user.id);
      res.json({
        enabled: state.enabled,
        enabledAt: state.enabledAt,
        emailConfigured: getEmailTransportStatus().configured,
      });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/auth/mfa/setup', isAuthenticated, async (req: any, res, next) => {
    try {
      const secret = generateTotpSecret();
      await saveUserTotpPending(req.user.id, secret);
      const [cfgRow] = await db
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.key, 'platform_config_v1'));
      const platformCfg = resolvePlatformConfig(cfgRow?.value as any);
      const otpAuthUri = buildTotpOtpAuthUri({
        issuer: platformCfg.defaultSenderName || 'dingzi',
        accountName: req.user.email,
        secret,
      });
      res.json({ secret, otpAuthUri });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/auth/mfa/enable', isAuthenticated, async (req: any, res, next) => {
    try {
      const { code } = z
        .object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code') })
        .strict()
        .parse(req.body);
      const state = await getUserTotpState(req.user.id);
      if (!state.pendingSecret) {
        return res.status(400).json({ message: 'Start 2FA setup first before verifying a code.' });
      }
      if (!verifyTotpCode(state.pendingSecret, code)) {
        return res.status(400).json({ message: 'Invalid 6-digit code. Check your authenticator clock and try again.' });
      }
      await activateUserTotp(req.user.id, state.pendingSecret);
      res.json({ enabled: true });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/auth/mfa/disable', isAuthenticated, async (req: any, res, next) => {
    try {
      const body = z
        .object({
          currentPassword: z.string().min(1).max(72),
          code: z.string().trim().regex(/^\d{6}$/).optional(),
        })
        .strict()
        .parse(req.body);
      const fullUser = await storage.getUser(req.user.id);
      if (!fullUser || !(await bcrypt.compare(body.currentPassword, fullUser.password))) {
        return res.status(401).json({ message: 'Current password is incorrect.' });
      }
      const state = await getUserTotpState(req.user.id);
      if (state.enabled && state.secret && body.code && !verifyTotpCode(state.secret, body.code)) {
        return res.status(401).json({ message: 'Authenticator code is incorrect.' });
      }
      await disableUserTotp(req.user.id);
      res.json({ enabled: false });
    } catch (e) {
      next(e);
    }
  });
}
