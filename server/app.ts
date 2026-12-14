import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  clearSessionCookie,
  extractAuthFromRequest,
  hashPassword,
  isClinicInitialized,
  requireAuth,
  requireRole,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  resolveOrProvisionStaffProfile,
  requireSupabaseAuth,
  requireSupabaseRole,
  getBootstrapDoctorEmail,
  writeSupabaseAuditLog,
  type SupabaseAuthenticatedRequest,
} from './authSupabase.ts';
import { db, getClinicTodayDate as getSqliteClinicTodayDate, initDatabase, writeAuditLog } from './db.ts';
import { patientsRouter } from './routes/patients.ts';
import { paymentsRouter } from './routes/payments.ts';
import { prescriptionsRouter } from './routes/prescriptions.ts';
import { reportsAndSettingsRouter } from './routes/reportsAndSettings.ts';
import { supabasePatientsRouter } from './routes/supabasePatients.ts';
import { supabasePaymentsRouter } from './routes/supabasePayments.ts';
import { supabasePrescriptionsRouter } from './routes/supabasePrescriptions.ts';
import { supabaseReportsAndSettingsRouter } from './routes/supabaseReportsAndSettings.ts';
import {
  createEphemeralSupabaseAuthClient,
  getClientIp,
  getClinicTodayDate,
  getMissingSupabaseServerVars,
  getPublicSupabaseConfig,
  getSupabaseAdmin,
  isSupabaseConfigured,
  isUuid,
} from './supabase.ts';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security headers (iframe-safe for AI Studio preview: intentionally omits X-Frame-Options)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

app.use(express.json({ limit: '1mb' }));

const IS_VERCEL = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);

function getRuntimeMode(): 'supabase' | 'local' | 'unconfigured' {
  if (isSupabaseConfigured()) return 'supabase';
  if (!IS_VERCEL) return 'local';
  return 'unconfigured';
}

let localDbReady = false;
function ensureLocalDb(): void {
  if (!localDbReady) {
    initDatabase();
    localDbReady = true;
  }
}

function sendUnconfiguredResponse(res: Response): void {
  const missingAll = getMissingSupabaseServerVars();
  const required = missingAll.filter((v) => v !== 'SUPABASE_ANON_KEY');
  const error =
    required.length > 0
      ? `Supabase is not configured on Vercel yet. Add ${required.join(' and ')} in Vercel Environment Variables and redeploy.`
      : 'Database authentication service is not configured.';
  res.status(503).json({
    error,
    missingEnvVars: missingAll,
  });
}

// ============================================================================
// Recovery Key & Auth Rate Limiter Helpers
// ============================================================================
const RECOVERY_CHARSET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateRecoveryKey(): string {
  const bytes = crypto.randomBytes(16);
  let raw = '';
  for (let i = 0; i < 16; i += 1) {
    raw += RECOVERY_CHARSET[bytes[i] % RECOVERY_CHARSET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

function normalizeRecoveryKey(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashSecret(value: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(value, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyHashedSecret(value: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(value, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function verifyEnvRecoveryKey(candidate: string): boolean {
  const configured = process.env.RECOVERY_KEY?.trim();
  if (!configured || configured.length < 12) return false;
  const candidateDigest = crypto.createHash('sha256').update(candidate.trim()).digest();
  const configuredDigest = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(candidateDigest, configuredDigest);
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}
const authRateLimits = new Map<string, RateLimitEntry>();
const MAX_AUTH_ATTEMPTS = 5;
const RATE_WINDOW_MS = 15 * 60 * 1000;

function checkRateLimit(key: string): { blocked: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  if (authRateLimits.size > 500) {
    for (const [k, v] of authRateLimits.entries()) {
      if (now > v.resetAt) authRateLimits.delete(k);
    }
  }
  const entry = authRateLimits.get(key);
  if (!entry || now > entry.resetAt) {
    if (entry) authRateLimits.delete(key);
    return { blocked: false, retryAfterSeconds: 0 };
  }
  if (entry.count >= MAX_AUTH_ATTEMPTS) {
    return {
      blocked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { blocked: false, retryAfterSeconds: 0 };
}

function recordAuthAttempt(key: string): void {
  const now = Date.now();
  const entry = authRateLimits.get(key);
  if (!entry || now > entry.resetAt) {
    authRateLimits.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearAuthAttempts(key: string): void {
  authRateLimits.delete(key);
}

// ============================================================================
// Zod Schemas
// ============================================================================
const loginSchema = z.object({
  email: z.string().trim().email('Valid email address is required').max(150),
  password: z.string().min(1, 'Password is required').max(128),
});

const registerAccountSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required (min 2 characters)').max(100),
  email: z.string().trim().email('Valid email address is required').max(150),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const resetPasswordByKeySchema = z.object({
  email: z.string().trim().email('Valid email address is required').max(150),
  recoveryKey: z.string().trim().min(6, 'Recovery key is required').max(128),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

const createStaffInviteSchema = z.object({
  fullName: z.string().trim().min(2, 'Assistant name is required').max(100),
  email: z.string().trim().email('Valid email address is required').max(150),
  role: z.literal('receptionist').optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128).optional(),
});

const toggleStaffSchema = z.object({
  isActive: z.boolean(),
});

const DEFAULT_CHAMBER_INFO = {
  chamber_name: 'Masud Homeo Chamber',
  chamber_name_bn: 'মাসুদ হোমিও চেম্বার',
  doctor_name: 'Dr. Mazharul Islam Masud',
  doctor_name_bn: 'ডা. মাজহারুল ইসলাম মাসুদ',
  qualifications: 'DHMS (Dhaka), BHMS',
};

// ============================================================================
// Dual-Mode Auth Middlewares (Supabase Primary | Local SQLite Preview Fallback)
// ============================================================================
function requireActiveAuth(req: Request, res: Response, next: NextFunction): void {
  const mode = getRuntimeMode();
  if (mode === 'supabase') {
    void requireSupabaseAuth(req as SupabaseAuthenticatedRequest, res, next);
    return;
  }
  if (mode === 'local') {
    ensureLocalDb();
    requireAuth(req as AuthenticatedRequest, res, next);
    return;
  }
  res.status(503);
  sendUnconfiguredResponse(res);
}

function requireActiveRole(role: 'doctor' | 'receptionist') {
  return (req: Request, res: Response, next: NextFunction): void => {
    const mode = getRuntimeMode();
    if (mode === 'supabase') {
      requireSupabaseRole(role)(req as SupabaseAuthenticatedRequest, res, next);
      return;
    }
    if (mode === 'local') {
      requireRole(role)(req as AuthenticatedRequest, res, next);
      return;
    }
    sendUnconfiguredResponse(res);
  };
}

// ============================================================================
// Health Check
// ============================================================================
app.get('/api/health', async (_req, res) => {
  const mode = getRuntimeMode();
  if (mode === 'unconfigured') {
    const missingEnvVars = getMissingSupabaseServerVars();
    res.status(503).json({
      ok: false,
      error: `Supabase environment variables are missing on Vercel (${missingEnvVars.join(', ')}).`,
      missingEnvVars,
    });
    return;
  }

  if (mode === 'local') {
    try {
      ensureLocalDb();
      db.prepare('SELECT 1').get();
      res.json({
        ok: true,
        service: 'masud-homeo-chamber',
        storage: 'sqlite-local',
      });
    } catch {
      res.status(503).json({ ok: false, error: 'Database unavailable' });
    }
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('settings').select('id').limit(1);
    if (error) {
      res.status(503).json({ ok: false, error: 'Database unavailable' });
      return;
    }
    res.json({
      ok: true,
      service: 'masud-homeo-chamber',
      storage: 'supabase-postgresql',
    });
  } catch {
    res.status(503).json({ ok: false, error: 'Database unavailable' });
  }
});

// ============================================================================
// Auth Status & Session Verification
// ============================================================================
app.get('/api/auth/status', async (_req, res) => {
  const mode = getRuntimeMode();

  if (mode === 'unconfigured') {
    res.json({
      initialized: false,
      hasDoctor: false,
      hasAssistant: false,
      authProvider: 'unconfigured',
      supabaseConfigured: false,
      supabaseConfig: null,
      missingEnvVars: getMissingSupabaseServerVars(),
      chamber: DEFAULT_CHAMBER_INFO,
    });
    return;
  }

  if (mode === 'local') {
    try {
      ensureLocalDb();
      const hasDoctor = isClinicInitialized();
      const assistantRow = db
        .prepare("SELECT COUNT(*) as count FROM staff_users WHERE role = 'receptionist'")
        .get() as { count: number };
      const chamberRow = db
        .prepare(
          'SELECT chamber_name, chamber_name_bn, doctor_name, doctor_name_bn, qualifications FROM settings LIMIT 1'
        )
        .get() as typeof DEFAULT_CHAMBER_INFO | undefined;

      res.json({
        initialized: hasDoctor,
        hasDoctor,
        hasAssistant: assistantRow.count > 0,
        authProvider: 'local-auth',
        supabaseConfigured: false,
        supabaseConfig: null,
        chamber: chamberRow ?? DEFAULT_CHAMBER_INFO,
      });
    } catch (err) {
      console.error('Local auth status error:', err);
      res.json({
        initialized: false,
        hasDoctor: false,
        hasAssistant: false,
        authProvider: 'local-auth',
        supabaseConfigured: false,
        supabaseConfig: null,
        chamber: DEFAULT_CHAMBER_INFO,
      });
    }
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const [doctorRes, assistantProfileRes, assistantInviteRes, settingsRes] = await Promise.all([
      supabase.from('staff_profiles').select('id').eq('role', 'doctor').limit(1),
      supabase.from('staff_profiles').select('id').eq('role', 'receptionist').limit(1),
      supabase.from('staff_invites').select('slot').eq('slot', 'assistant').limit(1),
      supabase
        .from('settings')
        .select('chamber_name, chamber_name_bn, doctor_name, doctor_name_bn, qualifications')
        .limit(1)
        .maybeSingle(),
    ]);

    const hasDoctor = (doctorRes.data?.length ?? 0) > 0;
    const hasAssistant =
      (assistantProfileRes.data?.length ?? 0) > 0 || (assistantInviteRes.data?.length ?? 0) > 0;

    res.json({
      initialized: hasDoctor,
      hasDoctor,
      hasAssistant,
      authProvider: 'supabase-auth',
      supabaseConfigured: true,
      supabaseConfig: getPublicSupabaseConfig(),
      chamber: settingsRes.data ?? DEFAULT_CHAMBER_INFO,
    });
  } catch (err) {
    console.error('Auth status error:', err);
    res.json({
      initialized: false,
      hasDoctor: false,
      hasAssistant: false,
      authProvider: 'supabase-auth',
      supabaseConfigured: true,
      supabaseConfig: getPublicSupabaseConfig(),
      chamber: DEFAULT_CHAMBER_INFO,
    });
  }
});

// ============================================================================
// Sign In (Email + Password) — Works in both Supabase Mode & Local Preview
// ============================================================================
app.post('/api/auth/login', async (req, res) => {
  const mode = getRuntimeMode();
  if (mode === 'unconfigured') {
    sendUnconfiguredResponse(res);
    return;
  }

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Email and password are required.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const rateKey = `login:${getClientIp(req) || 'unknown'}:${normalizedEmail}`;
  const limit = checkRateLimit(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many sign-in attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  if (mode === 'local') {
    ensureLocalDb();

    const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
    const envDoctorPassword = process.env.DOCTOR_PASSWORD?.trim();
    if (envDoctorEmail && envDoctorPassword && normalizedEmail === envDoctorEmail) {
      const a = crypto.createHash('sha256').update(parsed.data.password).digest();
      const b = crypto.createHash('sha256').update(envDoctorPassword).digest();
      if (crypto.timingSafeEqual(a, b)) {
        clearAuthAttempts(rateKey);
        const user = {
          id: 'env-doctor',
          email: envDoctorEmail,
          fullName: DEFAULT_CHAMBER_INFO.doctor_name,
          role: 'doctor' as const,
        };
        const token = signSessionToken(user);
        setSessionCookie(res, token);
        writeAuditLog({
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'LOGIN',
          tableName: 'staff_users',
          recordId: user.id,
          ipAddress: getClientIp(req),
        });
        res.json({ ok: true, user, token });
        return;
      }
      recordAuthAttempt(rateKey);
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const row = db
      .prepare(
        'SELECT id, email, full_name, role, password_hash, is_active, email_verified FROM staff_users WHERE LOWER(email) = ?'
      )
      .get(normalizedEmail) as
      | {
          id: string;
          email: string;
          full_name: string;
          role: 'doctor' | 'receptionist';
          password_hash: string;
          is_active: number;
          email_verified: number;
        }
      | undefined;

    if (!row || row.email_verified !== 1 || !verifyPassword(parsed.data.password, row.password_hash)) {
      recordAuthAttempt(rateKey);
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (row.is_active !== 1) {
      res.status(403).json({ error: 'Your staff account has been deactivated. Contact the Doctor.' });
      return;
    }

    clearAuthAttempts(rateKey);
    const user = {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
    };
    const token = signSessionToken(user);
    setSessionCookie(res, token);
    writeAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'LOGIN',
      tableName: 'staff_users',
      recordId: user.id,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, user, token });
    return;
  }

  // Supabase Auth mode
  try {
    const authClient = createEphemeralSupabaseAuthClient();
    const { data, error } = await authClient.auth.signInWithPassword({
      email: normalizedEmail,
      password: parsed.data.password,
    });

    if (error || !data.session || !data.user) {
      recordAuthAttempt(rateKey);
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const resolution = await resolveOrProvisionStaffProfile({
      userId: data.user.id,
      email: normalizedEmail,
      rawName: data.user.user_metadata?.full_name || data.user.user_metadata?.name,
      ipAddress: getClientIp(req),
    });

    if (!resolution.ok) {
      res.status(resolution.status).json({ error: resolution.error });
      return;
    }

    clearAuthAttempts(rateKey);
    await writeSupabaseAuditLog({
      actor: resolution.user,
      action: 'LOGIN',
      tableName: 'staff_profiles',
      recordId: resolution.user.id,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      user: resolution.user,
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
    });
  } catch (err) {
    console.error('Supabase login error:', err);
    res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

// ============================================================================
// Doctor Registration (1 Primary Doctor max, Email + Password)
// ============================================================================
app.post('/api/auth/register-doctor', async (req, res) => {
  const mode = getRuntimeMode();
  if (mode === 'unconfigured') {
    sendUnconfiguredResponse(res);
    return;
  }

  const rateKey = `docreg:${getClientIp(req) || 'unknown'}`;
  const limit = checkRateLimit(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many registration attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  const parsed = registerAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    recordAuthAttempt(rateKey);
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();

  if (mode === 'local') {
    try {
      ensureLocalDb();
      if (isClinicInitialized()) {
        res.status(409).json({ error: 'Doctor account is already registered. Please sign in.' });
        return;
      }

      const existingEmail = db
        .prepare('SELECT id FROM staff_users WHERE LOWER(email) = ?')
        .get(normalizedEmail) as { id: string } | undefined;
      if (existingEmail) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const doctorId = crypto.randomUUID();
      const recoveryKey = generateRecoveryKey();
      const recoveryKeyHash = hashSecret(normalizeRecoveryKey(recoveryKey));
      const passwordHash = hashPassword(parsed.data.password);

      db.prepare(
        `INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified, email_verified_at, recovery_key_hash)
         VALUES (?, ?, ?, 'doctor', ?, 1, 1, datetime('now'), ?)`
      ).run(doctorId, normalizedEmail, parsed.data.fullName, passwordHash, recoveryKeyHash);

      clearAuthAttempts(rateKey);
      const doctorUser = {
        id: doctorId,
        email: normalizedEmail,
        fullName: parsed.data.fullName,
        role: 'doctor' as const,
      };
      const token = signSessionToken(doctorUser);
      setSessionCookie(res, token);

      writeAuditLog({
        actorId: doctorUser.id,
        actorEmail: doctorUser.email,
        actorRole: doctorUser.role,
        action: 'DOCTOR_REGISTERED',
        tableName: 'staff_users',
        recordId: doctorUser.id,
        newData: { email: normalizedEmail, role: 'doctor' },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ ok: true, user: doctorUser, recoveryKey, token });
    } catch (err) {
      console.error('Local register doctor error:', err);
      res.status(500).json({ error: 'Unable to complete doctor registration.' });
    }
    return;
  }

  // Supabase mode
  const supabase = getSupabaseAdmin();
  try {
    const [existingDoctorRes, existingEmailRes] = await Promise.all([
      supabase.from('staff_profiles').select('id').eq('role', 'doctor').limit(1),
      supabase.from('staff_profiles').select('id').ilike('email', normalizedEmail).limit(1),
    ]);

    if (existingDoctorRes.error) throw new Error(existingDoctorRes.error.message);
    if (existingEmailRes.error) throw new Error(existingEmailRes.error.message);

    if ((existingDoctorRes.data?.length ?? 0) > 0) {
      res.status(409).json({ error: 'Doctor account is already registered. Please sign in.' });
      return;
    }
    if ((existingEmailRes.data?.length ?? 0) > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const recoveryKey = generateRecoveryKey();
    const recoveryKeyHash = hashSecret(normalizeRecoveryKey(recoveryKey));

    const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
      email: normalizedEmail,
      password: parsed.data.password,
      email_confirm: true,
      user_metadata: { full_name: parsed.data.fullName },
      app_metadata: { recovery_key_hash: recoveryKeyHash },
    });

    if (authErr || !authData.user) {
      recordAuthAttempt(rateKey);
      const msg = authErr?.message?.toLowerCase().includes('already')
        ? 'An account with this email already exists. Please sign in or reset your password.'
        : authErr?.message || 'Unable to create Doctor account.';
      res.status(409).json({ error: msg });
      return;
    }

    const { error: profileErr } = await supabase.from('staff_profiles').insert({
      id: authData.user.id,
      email: normalizedEmail,
      full_name: parsed.data.fullName,
      role: 'doctor',
      is_active: true,
    });

    if (profileErr) {
      await supabase.auth.admin.deleteUser(authData.user.id).catch(() => undefined);
      if (profileErr.code === '23505') {
        res.status(409).json({ error: 'Doctor account is already registered. Please sign in.' });
        return;
      }
      throw new Error(profileErr.message);
    }

    clearAuthAttempts(rateKey);
    const doctorUser = {
      id: authData.user.id,
      email: normalizedEmail,
      fullName: parsed.data.fullName,
      role: 'doctor' as const,
    };

    const authClient = createEphemeralSupabaseAuthClient();
    const { data: signInData } = await authClient.auth
      .signInWithPassword({ email: normalizedEmail, password: parsed.data.password })
      .catch(() => ({ data: { session: null } }));

    await writeSupabaseAuditLog({
      actor: doctorUser,
      action: 'DOCTOR_REGISTERED',
      tableName: 'staff_profiles',
      recordId: doctorUser.id,
      newData: { email: normalizedEmail, role: 'doctor' },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      ok: true,
      user: doctorUser,
      recoveryKey,
      ...(signInData?.session
        ? { token: signInData.session.access_token, refreshToken: signInData.session.refresh_token }
        : {}),
    });
  } catch (err) {
    console.error('Register doctor error:', err);
    res.status(500).json({ error: 'Unable to complete doctor registration.' });
  }
});

// ============================================================================
// Assistant Registration (1 Assistant max, Email + Password)
// ============================================================================
app.post('/api/auth/register-assistant', async (req, res) => {
  const mode = getRuntimeMode();
  if (mode === 'unconfigured') {
    sendUnconfiguredResponse(res);
    return;
  }

  const rateKey = `asstreg:${getClientIp(req) || 'unknown'}`;
  const limit = checkRateLimit(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many registration attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  const parsed = registerAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    recordAuthAttempt(rateKey);
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();

  if (mode === 'local') {
    try {
      ensureLocalDb();
      if (!isClinicInitialized()) {
        res.status(400).json({ error: 'Doctor account must be registered first.' });
        return;
      }

      const existingAsst = db
        .prepare("SELECT id, email, is_active, email_verified FROM staff_users WHERE role = 'receptionist' LIMIT 1")
        .get() as
        | { id: string; email: string; is_active: number; email_verified: number }
        | undefined;

      if (existingAsst) {
        if (existingAsst.email_verified === 1) {
          res.status(409).json({ error: 'Assistant account is already registered. Please sign in.' });
          return;
        }
        if (existingAsst.is_active !== 1 || existingAsst.email.toLowerCase() !== normalizedEmail) {
          recordAuthAttempt(rateKey);
          res.status(403).json({
            error: 'Assistant registration is restricted to the email authorized by the Doctor.',
          });
          return;
        }
      }

      const existingEmail = db
        .prepare('SELECT id, role FROM staff_users WHERE LOWER(email) = ?')
        .get(normalizedEmail) as { id: string; role: string } | undefined;

      if (existingEmail && (!existingAsst || existingEmail.id !== existingAsst.id)) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const recoveryKey = generateRecoveryKey();
      const recoveryKeyHash = hashSecret(normalizeRecoveryKey(recoveryKey));
      const passwordHash = hashPassword(parsed.data.password);

      let assistantId: string;
      if (existingAsst) {
        assistantId = existingAsst.id;
        db.prepare(
          `UPDATE staff_users
           SET full_name = ?, password_hash = ?, email_verified = 1, email_verified_at = datetime('now'),
               recovery_key_hash = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(parsed.data.fullName, passwordHash, recoveryKeyHash, assistantId);
      } else {
        assistantId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified, email_verified_at, recovery_key_hash)
           VALUES (?, ?, ?, 'receptionist', ?, 1, 1, datetime('now'), ?)`
        ).run(assistantId, normalizedEmail, parsed.data.fullName, passwordHash, recoveryKeyHash);
      }

      clearAuthAttempts(rateKey);
      const assistantUser = {
        id: assistantId,
        email: normalizedEmail,
        fullName: parsed.data.fullName,
        role: 'receptionist' as const,
      };
      const token = signSessionToken(assistantUser);
      setSessionCookie(res, token);

      writeAuditLog({
        actorId: assistantUser.id,
        actorEmail: assistantUser.email,
        actorRole: assistantUser.role,
        action: 'ASSISTANT_REGISTERED',
        tableName: 'staff_users',
        recordId: assistantUser.id,
        newData: { email: normalizedEmail, role: 'receptionist' },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ ok: true, user: assistantUser, recoveryKey, token });
    } catch (err) {
      console.error('Local register assistant error:', err);
      res.status(500).json({ error: 'Unable to complete assistant registration.' });
    }
    return;
  }

  // Supabase mode
  const supabase = getSupabaseAdmin();
  try {
    const [doctorRes, existingAsstRes, existingEmailRes, inviteRes] = await Promise.all([
      supabase.from('staff_profiles').select('id').eq('role', 'doctor').limit(1),
      supabase.from('staff_profiles').select('id').eq('role', 'receptionist').limit(1),
      supabase.from('staff_profiles').select('id').ilike('email', normalizedEmail).limit(1),
      supabase.from('staff_invites').select('slot, email, is_active').eq('slot', 'assistant').maybeSingle(),
    ]);

    if (doctorRes.error) throw new Error(doctorRes.error.message);
    if (existingAsstRes.error) throw new Error(existingAsstRes.error.message);
    if (existingEmailRes.error) throw new Error(existingEmailRes.error.message);
    if (inviteRes.error) throw new Error(inviteRes.error.message);

    if ((doctorRes.data?.length ?? 0) === 0) {
      res.status(400).json({ error: 'Doctor account must be registered first.' });
      return;
    }
    if ((existingAsstRes.data?.length ?? 0) > 0) {
      res.status(409).json({ error: 'Assistant account is already registered. Please sign in.' });
      return;
    }
    if ((existingEmailRes.data?.length ?? 0) > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    if (inviteRes.data) {
      if (!inviteRes.data.is_active || inviteRes.data.email.trim().toLowerCase() !== normalizedEmail) {
        recordAuthAttempt(rateKey);
        res.status(403).json({
          error: 'Assistant registration is restricted to the email authorized by the Doctor.',
        });
        return;
      }
    }

    const recoveryKey = generateRecoveryKey();
    const recoveryKeyHash = hashSecret(normalizeRecoveryKey(recoveryKey));

    const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
      email: normalizedEmail,
      password: parsed.data.password,
      email_confirm: true,
      user_metadata: { full_name: parsed.data.fullName },
      app_metadata: { recovery_key_hash: recoveryKeyHash },
    });

    if (authErr || !authData.user) {
      recordAuthAttempt(rateKey);
      const msg = authErr?.message?.toLowerCase().includes('already')
        ? 'An account with this email already exists. Please sign in or reset your password.'
        : authErr?.message || 'Unable to create Assistant account.';
      res.status(409).json({ error: msg });
      return;
    }

    const { error: profileErr } = await supabase.from('staff_profiles').insert({
      id: authData.user.id,
      email: normalizedEmail,
      full_name: parsed.data.fullName,
      role: 'receptionist',
      is_active: true,
    });

    if (profileErr) {
      await supabase.auth.admin.deleteUser(authData.user.id).catch(() => undefined);
      if (profileErr.code === '23505') {
        res.status(409).json({ error: 'Assistant account is already registered. Please sign in.' });
        return;
      }
      throw new Error(profileErr.message);
    }

    if (!inviteRes.data) {
      await supabase.from('staff_invites').insert({
        slot: 'assistant',
        email: normalizedEmail,
        full_name: parsed.data.fullName,
        is_active: true,
      });
    }

    clearAuthAttempts(rateKey);
    const assistantUser = {
      id: authData.user.id,
      email: normalizedEmail,
      fullName: parsed.data.fullName,
      role: 'receptionist' as const,
    };

    const authClient = createEphemeralSupabaseAuthClient();
    const { data: signInData } = await authClient.auth
      .signInWithPassword({ email: normalizedEmail, password: parsed.data.password })
      .catch(() => ({ data: { session: null } }));

    await writeSupabaseAuditLog({
      actor: assistantUser,
      action: 'ASSISTANT_REGISTERED',
      tableName: 'staff_profiles',
      recordId: assistantUser.id,
      newData: { email: normalizedEmail, role: 'receptionist' },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      ok: true,
      user: assistantUser,
      recoveryKey,
      ...(signInData?.session
        ? { token: signInData.session.access_token, refreshToken: signInData.session.refresh_token }
        : {}),
    });
  } catch (err) {
    console.error('Register assistant error:', err);
    res.status(500).json({ error: 'Unable to complete assistant registration.' });
  }
});

// ============================================================================
// Forgot Password — Recovery Key Reset (works without SMTP setup)
// ============================================================================
app.post('/api/auth/reset-password', async (req, res) => {
  const mode = getRuntimeMode();
  if (mode === 'unconfigured') {
    sendUnconfiguredResponse(res);
    return;
  }

  const parsed = resetPasswordByKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password reset request.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const rateKey = `reset:${getClientIp(req) || 'unknown'}:${normalizedEmail}`;
  const limit = checkRateLimit(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many reset attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  if (mode === 'local') {
    try {
      ensureLocalDb();
      const row = db
        .prepare(
          'SELECT id, email, full_name, role, is_active, recovery_key_hash FROM staff_users WHERE LOWER(email) = ?'
        )
        .get(normalizedEmail) as
        | {
            id: string;
            email: string;
            full_name: string;
            role: 'doctor' | 'receptionist';
            is_active: number;
            recovery_key_hash: string | null;
          }
        | undefined;

      if (!row || row.is_active !== 1) {
        recordAuthAttempt(rateKey);
        res.status(400).json({ error: 'Invalid email or recovery key.' });
        return;
      }

      const normalizedInputKey = normalizeRecoveryKey(parsed.data.recoveryKey);
      const matchesPersonalKey =
        Boolean(row.recovery_key_hash) && verifyHashedSecret(normalizedInputKey, row.recovery_key_hash!);
      const matchesEnvKey = row.role === 'doctor' && verifyEnvRecoveryKey(parsed.data.recoveryKey);

      if (!matchesPersonalKey && !matchesEnvKey) {
        recordAuthAttempt(rateKey);
        writeAuditLog({
          actorId: row.id,
          actorEmail: row.email,
          actorRole: row.role,
          action: 'PASSWORD_RESET_FAILED',
          tableName: 'staff_users',
          recordId: row.id,
          ipAddress: getClientIp(req),
        });
        res.status(400).json({ error: 'Invalid email or recovery key.' });
        return;
      }

      let issuedRecoveryKey: string | undefined;
      let nextRecoveryHash = row.recovery_key_hash;
      if (!nextRecoveryHash) {
        issuedRecoveryKey = generateRecoveryKey();
        nextRecoveryHash = hashSecret(normalizeRecoveryKey(issuedRecoveryKey));
      }

      const newPasswordHash = hashPassword(parsed.data.newPassword);
      db.prepare(
        `UPDATE staff_users
         SET password_hash = ?, recovery_key_hash = ?, email_verified = 1, updated_at = datetime('now')
         WHERE id = ?`
      ).run(newPasswordHash, nextRecoveryHash, row.id);

      clearAuthAttempts(rateKey);
      const user = {
        id: row.id,
        email: row.email,
        fullName: row.full_name,
        role: row.role,
      };
      const token = signSessionToken(user);
      setSessionCookie(res, token);

      writeAuditLog({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'PASSWORD_RESET_BY_RECOVERY_KEY',
        tableName: 'staff_users',
        recordId: user.id,
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        user,
        token,
        ...(issuedRecoveryKey ? { recoveryKey: issuedRecoveryKey } : {}),
      });
    } catch (err) {
      console.error('Local password reset error:', err);
      res.status(500).json({ error: 'Could not reset password.' });
    }
    return;
  }

  // Supabase mode
  try {
    const supabase = getSupabaseAdmin();
    const { data: profile, error: profErr } = await supabase
      .from('staff_profiles')
      .select('id, email, full_name, role, is_active')
      .ilike('email', normalizedEmail)
      .maybeSingle();

    if (profErr) throw new Error(profErr.message);

    if (!profile || !profile.is_active) {
      recordAuthAttempt(rateKey);
      res.status(400).json({ error: 'Invalid email or recovery key.' });
      return;
    }

    const { data: authUserData, error: userErr } = await supabase.auth.admin.getUserById(profile.id);
    if (userErr || !authUserData.user) {
      recordAuthAttempt(rateKey);
      res.status(400).json({ error: 'Invalid email or recovery key.' });
      return;
    }

    const storedHash =
      typeof authUserData.user.app_metadata?.recovery_key_hash === 'string'
        ? authUserData.user.app_metadata.recovery_key_hash
        : '';

    const normalizedInputKey = normalizeRecoveryKey(parsed.data.recoveryKey);
    const matchesPersonalKey = Boolean(storedHash) && verifyHashedSecret(normalizedInputKey, storedHash);
    const matchesEnvKey = profile.role === 'doctor' && verifyEnvRecoveryKey(parsed.data.recoveryKey);

    if (!matchesPersonalKey && !matchesEnvKey) {
      recordAuthAttempt(rateKey);
      await writeSupabaseAuditLog({
        actor: {
          id: profile.id,
          email: profile.email,
          fullName: profile.full_name,
          role: profile.role,
        },
        action: 'PASSWORD_RESET_FAILED',
        tableName: 'staff_profiles',
        recordId: profile.id,
        ipAddress: getClientIp(req),
      });
      res.status(400).json({ error: 'Invalid email or recovery key.' });
      return;
    }

    const nextAppMeta = { ...(authUserData.user.app_metadata || {}) };
    let issuedRecoveryKey: string | undefined;
    if (!storedHash) {
      issuedRecoveryKey = generateRecoveryKey();
      nextAppMeta.recovery_key_hash = hashSecret(normalizeRecoveryKey(issuedRecoveryKey));
    }

    const { error: updErr } = await supabase.auth.admin.updateUserById(profile.id, {
      password: parsed.data.newPassword,
      email_confirm: true,
      app_metadata: nextAppMeta,
    });

    if (updErr) throw new Error(updErr.message);

    clearAuthAttempts(rateKey);
    const user = {
      id: profile.id,
      email: profile.email,
      fullName: profile.full_name,
      role: profile.role as 'doctor' | 'receptionist',
    };

    const authClient = createEphemeralSupabaseAuthClient();
    const { data: signInData } = await authClient.auth
      .signInWithPassword({ email: normalizedEmail, password: parsed.data.newPassword })
      .catch(() => ({ data: { session: null } }));

    await writeSupabaseAuditLog({
      actor: user,
      action: 'PASSWORD_RESET_BY_RECOVERY_KEY',
      tableName: 'staff_profiles',
      recordId: profile.id,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      user,
      ...(signInData?.session
        ? { token: signInData.session.access_token, refreshToken: signInData.session.refresh_token }
        : {}),
      ...(issuedRecoveryKey ? { recoveryKey: issuedRecoveryKey } : {}),
    });
  } catch (err) {
    console.error('Password reset error:', err);
    res.status(500).json({ error: 'Could not reset password.' });
  }
});

// ============================================================================
// Current Session Profile & Recovery Key Regeneration
// ============================================================================
app.get('/api/auth/me', requireActiveAuth, (req: Request, res: Response) => {
  const authed = req as SupabaseAuthenticatedRequest | AuthenticatedRequest;
  res.json({ user: authed.user });
});

app.post('/api/auth/recovery-key/regenerate', requireActiveAuth, async (req: Request, res: Response) => {
  const authed = req as SupabaseAuthenticatedRequest | AuthenticatedRequest;
  if (!authed.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const mode = getRuntimeMode();
  if (mode === 'local') {
    try {
      ensureLocalDb();
      const recoveryKey = generateRecoveryKey();
      const recoveryKeyHash = hashSecret(normalizeRecoveryKey(recoveryKey));
      const info = db
        .prepare("UPDATE staff_users SET recovery_key_hash = ?, updated_at = datetime('now') WHERE id = ?")
        .run(recoveryKeyHash, authed.user.id);
      if (info.changes === 0) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      writeAuditLog({
        actorId: authed.user.id,
        actorEmail: authed.user.email,
        actorRole: authed.user.role,
        action: 'RECOVERY_KEY_REGENERATED',
        tableName: 'staff_users',
        recordId: authed.user.id,
        ipAddress: getClientIp(req),
      });
      res.json({ recoveryKey });
    } catch (err) {
      console.error('Local regenerate recovery key error:', err);
      res.status(500).json({ error: 'Could not regenerate recovery key.' });
    }
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: userData, error: getErr } = await supabase.auth.admin.getUserById(authed.user.id);
    if (getErr || !userData.user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const recoveryKey = generateRecoveryKey();
    const recoveryKeyHash = hashSecret(normalizeRecoveryKey(recoveryKey));
    const { error: updErr } = await supabase.auth.admin.updateUserById(authed.user.id, {
      app_metadata: { ...(userData.user.app_metadata || {}), recovery_key_hash: recoveryKeyHash },
    });
    if (updErr) throw new Error(updErr.message);

    await writeSupabaseAuditLog({
      actor: authed.user,
      action: 'RECOVERY_KEY_REGENERATED',
      tableName: 'staff_profiles',
      recordId: authed.user.id,
      ipAddress: getClientIp(req),
    });

    res.json({ recoveryKey });
  } catch (err) {
    console.error('Regenerate recovery key error:', err);
    res.status(500).json({ error: 'Could not regenerate recovery key.' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  const mode = getRuntimeMode();
  if (mode === 'local') {
    ensureLocalDb();
    const auth = extractAuthFromRequest(req);
    if (auth?.user) {
      writeAuditLog({
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: 'LOGOUT',
        tableName: 'staff_users',
        recordId: auth.user.id,
        ipAddress: getClientIp(req),
      });
    }
    clearSessionCookie(res);
    res.json({ ok: true });
    return;
  }

  const authHeader = req.headers.authorization;
  if (mode === 'supabase' && authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const supabase = getSupabaseAdmin();
        const { data } = await supabase.auth.getUser(token);
        if (data.user) {
          const { data: profile } = await supabase
            .from('staff_profiles')
            .select('id, email, full_name, role')
            .eq('id', data.user.id)
            .maybeSingle();

          if (profile) {
            await writeSupabaseAuditLog({
              actor: {
                id: profile.id,
                email: profile.email,
                fullName: profile.full_name,
                role: profile.role,
              },
              action: 'LOGOUT',
              tableName: 'staff_profiles',
              recordId: profile.id,
              ipAddress: getClientIp(req),
            });
          }
        }
      } catch {
        // Best-effort audit logging on logout
      }
    }
  }
  res.json({ ok: true });
});

// ============================================================================
// Doctor-only Staff Management (1 Doctor + 1 Assistant)
// ============================================================================
app.get('/api/auth/staff', requireActiveAuth, requireActiveRole('doctor'), async (_req, res) => {
  const mode = getRuntimeMode();
  if (mode === 'local') {
    try {
      ensureLocalDb();
      const staff = db
        .prepare(
          'SELECT id, email, full_name, role, is_active, email_verified, created_at FROM staff_users ORDER BY created_at ASC'
        )
        .all();
      res.json({ staff });
    } catch (err) {
      console.error('Local list staff error:', err);
      res.status(500).json({ error: 'Could not load staff list.' });
    }
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const [profilesRes, inviteRes] = await Promise.all([
      supabase
        .from('staff_profiles')
        .select('id, email, full_name, role, is_active, created_at')
        .order('created_at', { ascending: true }),
      supabase
        .from('staff_invites')
        .select('slot, email, full_name, is_active, created_at')
        .eq('slot', 'assistant')
        .maybeSingle(),
    ]);

    if (profilesRes.error) throw new Error(profilesRes.error.message);
    if (inviteRes.error) throw new Error(inviteRes.error.message);

    const staffList = (
      (profilesRes.data ?? []) as Array<{
        id: string;
        email: string;
        full_name: string;
        role: 'doctor' | 'receptionist';
        is_active: boolean;
        created_at: string;
      }>
    ).map((p) => ({
      id: p.id,
      email: p.email,
      full_name: p.full_name,
      role: p.role,
      is_active: p.is_active ? 1 : 0,
      email_verified: 1,
      created_at: p.created_at,
    }));

    const hasProfileReceptionist = staffList.some((m) => m.role === 'receptionist');
    if (!hasProfileReceptionist && inviteRes.data) {
      staffList.push({
        id: 'invite:assistant',
        email: inviteRes.data.email,
        full_name: inviteRes.data.full_name,
        role: 'receptionist',
        is_active: inviteRes.data.is_active ? 1 : 0,
        email_verified: 0,
        created_at: inviteRes.data.created_at,
      });
    }

    res.json({ staff: staffList });
  } catch (err) {
    console.error('List staff error:', err);
    res.status(500).json({ error: 'Could not load staff list.' });
  }
});

app.post('/api/auth/staff', requireActiveAuth, requireActiveRole('doctor'), async (req, res) => {
  const parsed = createStaffInviteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid assistant details.' });
    return;
  }

  const authed = req as SupabaseAuthenticatedRequest | AuthenticatedRequest;
  const normalizedEmail = parsed.data.email.toLowerCase();
  if (normalizedEmail === authed.user?.email.toLowerCase() || normalizedEmail === getBootstrapDoctorEmail()) {
    res.status(409).json({ error: 'This email is reserved for the Doctor account.' });
    return;
  }

  const mode = getRuntimeMode();
  if (mode === 'local') {
    try {
      ensureLocalDb();
      const existingAssistant = db
        .prepare("SELECT id FROM staff_users WHERE role = 'receptionist' LIMIT 1")
        .get() as { id: string } | undefined;
      if (existingAssistant) {
        res.status(409).json({
          error: 'Only one assistant account is allowed. Remove the existing assistant first.',
        });
        return;
      }

      const emailTaken = db
        .prepare('SELECT id FROM staff_users WHERE LOWER(email) = ?')
        .get(normalizedEmail) as { id: string } | undefined;
      if (emailTaken) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const assistantId = crypto.randomUUID();
      const hasPassword = Boolean(parsed.data.password);
      const passwordHash = hasPassword
        ? hashPassword(parsed.data.password!)
        : hashPassword(crypto.randomBytes(24).toString('hex'));

      db.prepare(
        `INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified)
         VALUES (?, ?, ?, 'receptionist', ?, 1, ?)`
      ).run(assistantId, normalizedEmail, parsed.data.fullName, passwordHash, hasPassword ? 1 : 0);

      const created = db
        .prepare('SELECT id, email, full_name, role, is_active, email_verified, created_at FROM staff_users WHERE id = ?')
        .get(assistantId);

      writeAuditLog({
        actorId: authed.user?.id,
        actorEmail: authed.user?.email,
        actorRole: authed.user?.role,
        action: 'ASSISTANT_INVITED',
        tableName: 'staff_users',
        recordId: assistantId,
        newData: { email: normalizedEmail, full_name: parsed.data.fullName, role: 'receptionist' },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ staff: created });
    } catch (err) {
      console.error('Local invite assistant error:', err);
      res.status(500).json({ error: 'Could not authorize assistant email.' });
    }
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const [existingProfileRes, existingInviteRes, emailTakenRes] = await Promise.all([
      supabase.from('staff_profiles').select('id').eq('role', 'receptionist').limit(1),
      supabase.from('staff_invites').select('slot').eq('slot', 'assistant').maybeSingle(),
      supabase.from('staff_profiles').select('id').ilike('email', normalizedEmail).limit(1),
    ]);

    if (existingProfileRes.error) throw new Error(existingProfileRes.error.message);
    if (existingInviteRes.error) throw new Error(existingInviteRes.error.message);
    if (emailTakenRes.error) throw new Error(emailTakenRes.error.message);

    if ((existingProfileRes.data?.length ?? 0) > 0 || existingInviteRes.data) {
      res.status(409).json({
        error: 'Only one assistant account is allowed. Remove the existing assistant first.',
      });
      return;
    }

    if ((emailTakenRes.data?.length ?? 0) > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const { data: invite, error: insErr } = await supabase
      .from('staff_invites')
      .insert({
        slot: 'assistant',
        email: normalizedEmail,
        full_name: parsed.data.fullName,
        is_active: true,
        created_by: authed.user?.id || null,
      })
      .select('*')
      .single();

    if (insErr) {
      if (insErr.code === '23505') {
        res.status(409).json({
          error: 'Only one assistant account is allowed. Remove the existing assistant first.',
        });
        return;
      }
      throw new Error(insErr.message);
    }

    await writeSupabaseAuditLog({
      actor: (authed as SupabaseAuthenticatedRequest).user,
      action: 'ASSISTANT_INVITED',
      tableName: 'staff_invites',
      recordId: 'assistant',
      newData: { email: normalizedEmail, full_name: parsed.data.fullName, role: 'receptionist' },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      staff: {
        id: 'invite:assistant',
        email: invite.email,
        full_name: invite.full_name,
        role: 'receptionist',
        is_active: 1,
        email_verified: 0,
        created_at: invite.created_at,
      },
    });
  } catch (err) {
    console.error('Invite assistant error:', err);
    res.status(500).json({ error: 'Could not authorize assistant email.' });
  }
});

app.patch('/api/auth/staff/:id', requireActiveAuth, requireActiveRole('doctor'), async (req, res) => {
  const parsed = toggleStaffSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status payload.' });
    return;
  }

  const targetId = req.params.id;
  const authed = req as SupabaseAuthenticatedRequest | AuthenticatedRequest;
  const mode = getRuntimeMode();

  if (mode === 'local') {
    try {
      ensureLocalDb();
      const target = db
        .prepare('SELECT id, role FROM staff_users WHERE id = ?')
        .get(targetId) as { id: string; role: string } | undefined;
      if (!target) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }
      if (target.role === 'doctor') {
        res.status(400).json({ error: 'Doctor account cannot be deactivated.' });
        return;
      }
      db.prepare("UPDATE staff_users SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(
        parsed.data.isActive ? 1 : 0,
        targetId
      );
      writeAuditLog({
        actorId: authed.user?.id,
        actorEmail: authed.user?.email,
        actorRole: authed.user?.role,
        action: parsed.data.isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        tableName: 'staff_users',
        recordId: targetId,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('Local toggle staff status error:', err);
      res.status(500).json({ error: 'Could not update staff status.' });
    }
    return;
  }

  try {
    const supabase = getSupabaseAdmin();

    if (targetId === 'invite:assistant') {
      const { data: invite, error: invErr } = await supabase
        .from('staff_invites')
        .select('slot, email')
        .eq('slot', 'assistant')
        .maybeSingle();

      if (invErr) throw new Error(invErr.message);
      if (!invite) {
        res.status(404).json({ error: 'Assistant invitation not found.' });
        return;
      }

      const { error: updErr } = await supabase
        .from('staff_invites')
        .update({ is_active: parsed.data.isActive })
        .eq('slot', 'assistant');

      if (updErr) throw new Error(updErr.message);

      await writeSupabaseAuditLog({
        actor: (authed as SupabaseAuthenticatedRequest).user,
        action: parsed.data.isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        tableName: 'staff_invites',
        recordId: 'assistant',
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
      return;
    }

    if (!isUuid(targetId)) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }

    const { data: target, error: fetchErr } = await supabase
      .from('staff_profiles')
      .select('id, role, email')
      .eq('id', targetId)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (!target) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }
    if (target.role === 'doctor') {
      res.status(400).json({ error: 'Doctor account cannot be deactivated.' });
      return;
    }

    const { error: updProfileErr } = await supabase
      .from('staff_profiles')
      .update({ is_active: parsed.data.isActive })
      .eq('id', targetId);

    if (updProfileErr) throw new Error(updProfileErr.message);

    await supabase
      .from('staff_invites')
      .update({ is_active: parsed.data.isActive })
      .eq('slot', 'assistant')
      .ilike('email', target.email);

    await writeSupabaseAuditLog({
      actor: (authed as SupabaseAuthenticatedRequest).user,
      action: parsed.data.isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      tableName: 'staff_profiles',
      recordId: targetId,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Toggle staff status error:', err);
    res.status(500).json({ error: 'Could not update staff status.' });
  }
});

app.delete('/api/auth/staff/:id', requireActiveAuth, requireActiveRole('doctor'), async (req, res) => {
  const targetId = req.params.id;
  const authed = req as SupabaseAuthenticatedRequest | AuthenticatedRequest;
  const mode = getRuntimeMode();

  if (mode === 'local') {
    try {
      ensureLocalDb();
      const target = db
        .prepare('SELECT id, role, email, full_name FROM staff_users WHERE id = ?')
        .get(targetId) as { id: string; role: string; email: string; full_name: string } | undefined;
      if (!target) {
        res.status(404).json({ error: 'Assistant account not found.' });
        return;
      }
      if (target.role === 'doctor') {
        res.status(400).json({ error: 'Doctor account cannot be removed.' });
        return;
      }
      db.prepare('DELETE FROM staff_users WHERE id = ?').run(targetId);
      writeAuditLog({
        actorId: authed.user?.id,
        actorEmail: authed.user?.email,
        actorRole: authed.user?.role,
        action: 'ASSISTANT_REMOVED',
        tableName: 'staff_users',
        recordId: targetId,
        oldData: { email: target.email, full_name: target.full_name, role: target.role },
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('Local remove staff error:', err);
      res.status(500).json({ error: 'Could not remove assistant.' });
    }
    return;
  }

  try {
    const supabase = getSupabaseAdmin();

    if (targetId === 'invite:assistant') {
      const { data: invite, error: invErr } = await supabase
        .from('staff_invites')
        .select('slot, email, full_name')
        .eq('slot', 'assistant')
        .maybeSingle();

      if (invErr) throw new Error(invErr.message);
      if (!invite) {
        res.status(404).json({ error: 'Assistant account not found.' });
        return;
      }

      const { error: delInvErr } = await supabase.from('staff_invites').delete().eq('slot', 'assistant');
      if (delInvErr) throw new Error(delInvErr.message);

      await writeSupabaseAuditLog({
        actor: (authed as SupabaseAuthenticatedRequest).user,
        action: 'ASSISTANT_REMOVED',
        tableName: 'staff_invites',
        recordId: 'assistant',
        oldData: { email: invite.email, full_name: invite.full_name, role: 'receptionist' },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
      return;
    }

    if (!isUuid(targetId)) {
      res.status(404).json({ error: 'Assistant account not found.' });
      return;
    }

    const { data: target, error: fetchErr } = await supabase
      .from('staff_profiles')
      .select('id, role, email, full_name')
      .eq('id', targetId)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (!target) {
      res.status(404).json({ error: 'Assistant account not found.' });
      return;
    }
    if (target.role === 'doctor') {
      res.status(400).json({ error: 'Doctor account cannot be removed.' });
      return;
    }

    const { error: delProfileErr } = await supabase.from('staff_profiles').delete().eq('id', targetId);
    if (delProfileErr) throw new Error(delProfileErr.message);

    await supabase.from('staff_invites').delete().eq('slot', 'assistant');

    await writeSupabaseAuditLog({
      actor: (authed as SupabaseAuthenticatedRequest).user,
      action: 'ASSISTANT_REMOVED',
      tableName: 'staff_profiles',
      recordId: targetId,
      oldData: { email: target.email, full_name: target.full_name, role: target.role },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Remove staff error:', err);
    res.status(500).json({ error: 'Could not remove assistant.' });
  }
});

// ============================================================================
// Patients, Search, Queue, Case History, Prescriptions, Payments & Reports
// ============================================================================
app.use('/api', (req, res, next) => {
  const mode = getRuntimeMode();
  if (mode === 'supabase') {
    next();
    return;
  }
  if (mode === 'local') {
    ensureLocalDb();
    next();
    return;
  }
  if (req.path === '/chamber/summary') {
    next();
    return;
  }
  sendUnconfiguredResponse(res);
});

// Mount mode-aware domain routers dynamically per request
const supabaseApiRouter = express.Router();
supabaseApiRouter.use(supabasePatientsRouter);
supabaseApiRouter.use(supabasePrescriptionsRouter);
supabaseApiRouter.use(supabasePaymentsRouter);
supabaseApiRouter.use(supabaseReportsAndSettingsRouter);

const localApiRouter = express.Router();
localApiRouter.use(patientsRouter);
localApiRouter.use(prescriptionsRouter);
localApiRouter.use(paymentsRouter);
localApiRouter.use(reportsAndSettingsRouter);

app.use('/api', (req, res, next) => {
  if (req.path === '/chamber/summary') {
    next();
    return;
  }
  const mode = getRuntimeMode();
  if (mode === 'supabase') {
    supabaseApiRouter(req, res, next);
    return;
  }
  if (mode === 'local') {
    localApiRouter(req, res, next);
    return;
  }
  sendUnconfiguredResponse(res);
});

// ============================================================================
// Chamber Summary Endpoint
// ============================================================================
app.get('/api/chamber/summary', requireActiveAuth, async (req: Request, res: Response) => {
  const authed = req as SupabaseAuthenticatedRequest | AuthenticatedRequest;
  const mode = getRuntimeMode();

  if (mode === 'local') {
    try {
      ensureLocalDb();
      const today = getSqliteClinicTodayDate();
      const patientsCount = (
        db.prepare('SELECT COUNT(*) as count FROM patients WHERE deleted_at IS NULL').get() as { count: number }
      ).count;
      const queueCount = (
        db
          .prepare(
            'SELECT COUNT(*) as count FROM visits v JOIN patients p ON p.id = v.patient_id WHERE v.visit_date = ? AND p.deleted_at IS NULL'
          )
          .get(today) as { count: number }
      ).count;
      const remediesCount = (db.prepare('SELECT COUNT(*) as count FROM remedies').get() as { count: number }).count;
      const chamber = db
        .prepare(
          'SELECT chamber_name, chamber_name_bn, doctor_name, doctor_name_bn, qualifications, chamber_address, chamber_phone FROM settings LIMIT 1'
        )
        .get();

      res.json({
        role: authed.user?.role,
        chamber: chamber ?? DEFAULT_CHAMBER_INFO,
        counts: {
          patients: patientsCount,
          todayQueue: queueCount,
          remedies: remediesCount,
        },
      });
    } catch (err) {
      console.error('Local chamber summary error:', err);
      res.status(500).json({ error: 'Could not load chamber summary.' });
    }
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const today = getClinicTodayDate();

    const [patientsRes, queueRes, remediesRes, chamberRes] = await Promise.all([
      supabase.from('patients').select('id', { count: 'exact', head: true }).is('deleted_at', null),
      supabase
        .from('visits')
        .select('id, patients!inner(deleted_at)', { count: 'exact', head: true })
        .eq('visit_date', today)
        .is('patients.deleted_at', null),
      supabase.from('remedies').select('id', { count: 'exact', head: true }),
      supabase
        .from('settings')
        .select(
          'chamber_name, chamber_name_bn, doctor_name, doctor_name_bn, qualifications, chamber_address, chamber_phone'
        )
        .limit(1)
        .maybeSingle(),
    ]);

    res.json({
      role: authed.user?.role,
      chamber: chamberRes.data ?? DEFAULT_CHAMBER_INFO,
      counts: {
        patients: patientsRes.count ?? 0,
        todayQueue: queueRes.count ?? 0,
        remedies: remediesRes.count ?? 0,
      },
    });
  } catch (err) {
    console.error('Chamber summary error:', err);
    res.status(500).json({ error: 'Could not load chamber summary.' });
  }
});

// Unknown API routes return clean JSON 404 instead of SPA HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Global error handler (prevents leaking stack traces or malformed JSON internals)
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});
