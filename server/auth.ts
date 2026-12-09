import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export type StaffRole = 'doctor' | 'receptionist';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: StaffRole;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : RUNTIME_FALLBACK_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function generateVerificationCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export type VerificationPurpose = 'email_verify' | 'password_reset';

export function hashVerificationCode(
  email: string,
  code: string,
  purpose: VerificationPurpose = 'email_verify'
): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${purpose}:${email.trim().toLowerCase()}:${code.trim()}`)
    .digest('hex');
}

export function verifyVerificationCodeHash(
  email: string,
  code: string,
  storedHash: string,
  purpose: VerificationPurpose = 'email_verify'
): boolean {
  const expected = hashVerificationCode(email, code, purpose);
  const actualBuf = Buffer.from(expected, 'utf8');
  const storedBuf = Buffer.from(storedHash, 'utf8');
  if (actualBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, storedBuf);
}

interface TokenPayload {
  sub: string;
  email: string;
  fullName: string;
  role: StaffRole;
  exp: number;
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export function signSessionToken(user: AuthUser): string {
  const payload: TokenPayload = {
    sub: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): AuthUser | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload.sub || !payload.email || !payload.role || Date.now() > payload.exp) {
      return null;
    }

    // Confirm user still exists and is active in DB (or matches env doctor override)
    const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
    const envDoctorPassword = process.env.DOCTOR_PASSWORD?.trim();
    if (
      envDoctorEmail &&
      envDoctorPassword &&
      payload.email.toLowerCase() === envDoctorEmail &&
      payload.role === 'doctor'
    ) {
      return {
        id: payload.sub,
        email: payload.email,
        fullName: payload.fullName,
        role: 'doctor',
      };
    }

    const row = db
      .prepare('SELECT id, email, full_name, role, is_active, email_verified FROM staff_users WHERE id = ?')
      .get(payload.sub) as
      | {
          id: string;
          email: string;
          full_name: string;
          role: StaffRole;
          is_active: number;
          email_verified: number;
        }
      | undefined;

    if (!row || row.is_active !== 1 || row.email_verified !== 1) return null;
    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
    };
  } catch {
    return null;
  }
}

export function isClinicInitialized(): boolean {
  const envEmail = process.env.DOCTOR_EMAIL?.trim();
  const envPass = process.env.DOCTOR_PASSWORD?.trim();
  if (envEmail && envPass) return true;

  const row = db
    .prepare("SELECT COUNT(*) as count FROM staff_users WHERE role = 'doctor' AND is_active = 1 AND email_verified = 1")
    .get() as { count: number };
  return row.count > 0;
}

// Login & Verification Rate Limiter (5 failed attempts per 15 minutes per key)
interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const loginAttempts = new Map<string, RateLimitEntry>();
const MAX_LOGIN_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

function pruneExpiredRateLimits(now: number): void {
  if (loginAttempts.size <= 500) return;
  for (const [key, entry] of loginAttempts.entries()) {
    if (now > entry.resetAt) {
      loginAttempts.delete(key);
    }
  }
}

export function getRateLimitStatus(key: string): { blocked: boolean; retryAfterSeconds: number; remaining: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    if (entry) loginAttempts.delete(key);
    return { blocked: false, retryAfterSeconds: 0, remaining: MAX_LOGIN_ATTEMPTS };
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return {
      blocked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      remaining: 0,
    };
  }
  return {
    blocked: false,
    retryAfterSeconds: 0,
    remaining: MAX_LOGIN_ATTEMPTS - entry.count,
  };
}

export function recordFailedLogin(key: string): void {
  const now = Date.now();
  pruneExpiredRateLimits(now);
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearFailedLogins(key: string): void {
  loginAttempts.delete(key);
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = verifySessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session.' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(role: StaffRole) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.user.role !== role) {
      res.status(403).json({ error: 'Access denied for your account role.' });
      return;
    }
    next();
  };
}
