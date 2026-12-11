import { Express, RequestHandler } from "express";
import session from "express-session";
import { db } from "./db";
import { accessAudit, loginSchema, pinLoginSchema, restaurants, sessions, staffAssignments, tenants, users } from "@shared/schema";
import { and, eq, lt, or, sql } from "drizzle-orm";
import bcrypt from "./passwords";
import { storage } from "./storage";
import { fromZodError } from "zod-validation-error";
import { rateLimit } from './httpSecurity';
import { safeError } from './securityHeaders';
import { computeStationPinLookup, formatStationPinSecret } from './pinSecurity';
import { getUserTotpState, verifyTotpCode } from './totpSecurity';
import { z } from 'zod';

export function sessionCookieName() {
  return process.env.COOKIE_SECURE === 'true' ? '__Host-cafe.sid' : 'connect.sid';
}

export function getSession() {
  const sessionTtl = 7 * 24 * 60 * 60 * 1000;
  class DatabaseSessionStore extends session.Store {
    get(sid: string, callback: (err: any, data?: any) => void) {
      db.select().from(sessions).where(eq(sessions.sid, sid)).then(([row]) => callback(null, row && row.expire > new Date() ? row.sess : null)).catch(callback);
    }
    set(sid: string, data: any, callback?: (err?: any) => void) {
      const expire = new Date(data.cookie.expires || Date.now() + sessionTtl);
      db.insert(sessions).values({ sid, sess: data, expire }).onConflictDoUpdate({ target: sessions.sid, set: { sess: data, expire } }).then(() => callback?.()).catch(err => callback?.(err));
    }
    destroy(sid: string, callback?: (err?: any) => void) {
      db.delete(sessions).where(eq(sessions.sid, sid)).then(() => callback?.()).catch(err => callback?.(err));
    }
  }
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 48) throw new Error('Configure a session secret of at least 48 characters');
  const sessionStore = new DatabaseSessionStore();
  if (process.env.CAFE_RUNTIME !== 'workers') db.delete(sessions).where(lt(sessions.expire, new Date())).catch(error => console.error('Session cleanup failed', safeError(error)));
  return session({
    name: sessionCookieName(),
    secret: process.env.SESSION_SECRET!,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: process.env.COOKIE_SECURE === "true",
      sameSite: "lax",
      path: '/',
      maxAge: sessionTtl,
    },
  });
}

// Dummy bcrypt hash used to equalize login latency when an email does not exist or is inactive.
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO9u6M6G3h3rM2wG2hX8q1L6vT6mE9q9S';

export async function setupAuth(app: Express) {
  app.use(getSession());

  // Login endpoint
  const ipLimit = rateLimit(100, 15 * 60 * 1000, req => req.ip || 'unknown');
  // An account's failure budget applies across source IPs and Worker instances.
  const accountLimit = rateLimit(10, 15 * 60 * 1000, req => String(req.body?.email || '').trim().toLowerCase().slice(0,254), true);
  app.post("/api/login", ipLimit, accountLimit, async (req, res) => {
    try {
      const totpCode = typeof req.body?.totpCode === 'string' ? req.body.totpCode.trim() : '';
      const rawLoginBody = { email: req.body?.email, password: req.body?.password };
      const validationResult = loginSchema.safeParse(rawLoginBody);
      if (!validationResult.success) {
        const validationError = fromZodError(validationResult.error);
        return res.status(400).json({ message: validationError.message });
      }

      const { email, password } = validationResult.data;

      // Find user by email
      const user = await storage.getUserByEmail(email);

      if (!user || user.accountStatus !== 'active' || !['admin','super_admin'].includes(user.role)) {
        await bcrypt.compare(password, DUMMY_BCRYPT_HASH).catch(() => {});
        return res.status(401).json({ message: "Invalid email or password" });
      }

      // Verify password
      const isValidPassword = await bcrypt.compare(password, user.password);

      if (!isValidPassword) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      // Enforce optional TOTP 2FA when enabled on this account
      const totpState = await getUserTotpState(user.id);
      if (totpState.enabled && totpState.secret) {
        if (!totpCode) {
          return res.status(401).json({
            message: "Enter your 6-digit authenticator code to finish signing in.",
            mfaRequired: true,
          });
        }
        if (!verifyTotpCode(totpState.secret, totpCode)) {
          return res.status(401).json({
            message: "Invalid 6-digit authenticator code.",
            mfaRequired: true,
          });
        }
      }

      if (user.role !== 'super_admin' && user.tenantId) {
        const [tenant] = await db.select({ status: tenants.status }).from(tenants).where(eq(tenants.id, user.tenantId));
        if (tenant?.status === 'suspended') {
          return res.status(403).json({ message: "This tenant organization is currently suspended." });
        }
      }

      // Set session
      await new Promise<void>((resolve, reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
      (req.session as any).userId = user.id;
      await new Promise<void>((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()));

      await db.insert(accessAudit).values({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        tenantId: user.tenantId || null,
        cafeId: null,
        cafeName: null,
        action: 'POST /api/login',
        status: 200,
      }).catch(() => {});

      // Sanitize password from response
      const { password: _, ...sanitizedUser } = user;

      res.json({
        success: true,
        user: sanitizedUser,
      });
    } catch (error) {
      console.error("Login error:", safeError(error));
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // 6-Digit Station PIN Login for Reception & Prep Terminals (scoped to venue slug or ID)
  const pinIpLimit = rateLimit(40, 15 * 60 * 1000, req => 'pin-ip:' + (req.ip || 'unknown'));
  const pinTenantLimit = rateLimit(
    20,
    15 * 60 * 1000,
    req => 'pin-tenant:' + String((req as any).resolvedPinTenantId || req.body?.venueCode || '').trim().toLowerCase().slice(0, 120),
    false,
  );
  app.post("/api/login/pin", pinIpLimit, async (req: any, res, next) => {
    try {
      const parsed = pinLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: fromZodError(parsed.error).message });
      }
      const codeNormalized = parsed.data.venueCode.trim().toLowerCase();
      const isUuid = z.string().uuid().safeParse(codeNormalized).success;
      const [cafe] = await db
        .select()
        .from(restaurants)
        .where(
          isUuid
            ? or(eq(restaurants.id, codeNormalized), sql`lower(${restaurants.slug}) = ${codeNormalized}`)
            : or(
                sql`lower(${restaurants.slug}) = ${codeNormalized}`,
                sql`lower(btrim(${restaurants.name})) = ${codeNormalized}`,
              ),
        )
        .limit(1);
      req.resolvedPinCafe = cafe || null;
      req.resolvedPinTenantId = cafe?.tenantId || codeNormalized;
      next();
    } catch (error) {
      console.error("PIN precheck error:", safeError(error));
      res.status(500).json({ message: "Internal server error" });
    }
  }, pinTenantLimit, async (req: any, res) => {
    try {
      const parsed = pinLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: fromZodError(parsed.error).message });
      }

      const cafe = req.resolvedPinCafe;
      if (!cafe || !cafe.tenantId || cafe.status !== 'active') {
        return res.status(401).json({ message: "Invalid venue code or station PIN" });
      }

      const [tenant] = await db.select().from(tenants).where(eq(tenants.id, cafe.tenantId));
      if (!tenant || tenant.status === 'suspended' || tenant.subscriptionStatus === 'cancelled') {
        return res.status(401).json({ message: "Invalid venue code or station PIN" });
      }

      const lookupHash = computeStationPinLookup(cafe.tenantId, parsed.data.pin);
      const [match] = await db
        .select({ assignment: staffAssignments, user: users })
        .from(staffAssignments)
        .innerJoin(users, eq(staffAssignments.userId, users.id))
        .where(
          and(
            eq(staffAssignments.isActive, true),
            eq(staffAssignments.pinTenantId, cafe.tenantId),
            eq(staffAssignments.pinLookupHash, lookupHash),
            sql`EXISTS (
              SELECT 1 FROM "staff_assignments" sa2
              WHERE sa2."user_id" = ${users.id}
                AND sa2."is_active" = true
                AND (
                  sa2."restaurant_id" = ${cafe.id}
                  OR (sa2."restaurant_id" IS NULL AND sa2."tenant_id" = ${cafe.tenantId})
                )
            )`,
          ),
        )
        .limit(1);

      if (
        !match ||
        !match.assignment.pinHash ||
        match.user.accountStatus !== 'active' ||
        !['admin', 'super_admin'].includes(match.user.role)
      ) {
        return res.status(401).json({ message: "Invalid venue code or station PIN" });
      }

      let validPin = await bcrypt.compare(formatStationPinSecret(parsed.data.pin), match.assignment.pinHash);
      if (!validPin && process.env.CAFE_RUNTIME !== 'workers') {
        validPin = await bcrypt.compare(parsed.data.pin, match.assignment.pinHash);
      }
      if (!validPin) {
        return res.status(401).json({ message: "Invalid venue code or station PIN" });
      }

      await new Promise<void>((resolve, reject) => req.session.regenerate((err: any) => (err ? reject(err) : resolve())));
      (req.session as any).userId = match.user.id;
      (req.session as any).cafeId = cafe.id;
      await new Promise<void>((resolve, reject) => req.session.save((err: any) => (err ? reject(err) : resolve())));

      await db.insert(accessAudit).values({
        actorId: match.user.id,
        actorEmail: match.user.email,
        actorRole: match.assignment.staffRole,
        tenantId: cafe.tenantId,
        cafeId: cafe.id,
        cafeName: cafe.name,
        action: 'POST /api/login/pin',
        status: 200,
      });

      const { password: _, ...sanitizedUser } = match.user;
      res.json({
        success: true,
        user: sanitizedUser,
        branchId: cafe.id,
      });
    } catch (error) {
      console.error("PIN login error:", safeError(error));
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // Logout endpoint
  app.post("/api/logout", (req, res) => {
    req.session.destroy((err) => {
      if (err) {
        return res.status(500).json({ message: "Failed to logout" });
      }
      res.clearCookie(sessionCookieName(), { path: '/', httpOnly: true, secure: process.env.COOKIE_SECURE === 'true', sameSite: 'lax' });
      res.json({ success: true });
    });
  });
}

export const isAuthenticated: RequestHandler = async (req, res, next) => {
  const userId = (req.session as any).userId;

  if (!userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    // Access control and the route share one live lookup within this request.
    // Express creates a fresh request object; roles are reloaded next time.
    const user = (req as any).user?.id === userId ? (req as any).user : await storage.getUser(userId);
    if (!user || user.accountStatus !== 'active') {
      return res.status(401).json({ message: "Unauthorized" });
    }
    if (!['admin', 'super_admin'].includes(user.role)) return res.status(403).json({ message: 'This account has no management role' });
    
    (req as any).user = user;
    next();
  } catch (error) {
    res.status(401).json({ message: "Unauthorized" });
  }
};

export const isSuperAdmin: RequestHandler = async (req, res, next) => {
  const userId = (req.session as any).userId;

  if (!userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const user = (req as any).user?.id === userId ? (req as any).user : await storage.getUser(userId);
    if (!user || user.accountStatus !== 'active' || user.role !== "super_admin") {
      return res.status(403).json({ message: "Forbidden: Super admin access required" });
    }
    
    (req as any).user = user;
    next();
  } catch (error) {
    res.status(401).json({ message: "Unauthorized" });
  }
};
