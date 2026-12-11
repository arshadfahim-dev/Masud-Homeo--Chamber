import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import { z } from 'zod';
import {
  clearFailedLogins,
  clearSessionCookie,
  extractAuthFromRequest,
  generateRecoveryKey,
  generateResetOtp,
  getRateLimitStatus,
  hashOtpCode,
  hashPassword,
  isClinicInitialized,
  isCsrfSafeForCookieAuth,
  normalizeRecoveryKey,
  recordFailedLogin,
  requireAuth,
  requireRole,
  setSessionCookie,
  signSessionToken,
  verifyEnvRecoveryKey,
  verifyOtpCode,
  verifyPassword,
  type AuthenticatedRequest,
  type AuthUser,
} from './auth.ts';
import { db, getClinicTodayDate, initDatabase, isEphemeralStorage, writeAuditLog } from './db.ts';
import { isEmailDeliveryConfigured, sendPasswordResetEmail } from './mailer.ts';
import { patientsRouter } from './routes/patients.ts';
import { paymentsRouter } from './routes/payments.ts';
import { prescriptionsRouter } from './routes/prescriptions.ts';
import { reportsAndSettingsRouter } from './routes/reportsAndSettings.ts';

initDatabase();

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

// ============================================================================
// Zod Schemas
// ============================================================================
const loginSchema = z.object({
  email: z.string().trim().email().max(150),
  password: z.string().min(1).max(128),
});

const registerDoctorSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(128),
});

const registerAssistantSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(128),
});

const createStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(128),
  role: z.literal('receptionist').optional(),
});

const toggleStaffSchema = z.object({
  isActive: z.boolean(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(150),
});

const resetPasswordSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('recovery_key'),
    email: z.string().trim().email().max(150),
    recoveryKey: z.string().trim().min(6).max(128),
    newPassword: z.string().min(8).max(128),
  }),
  z.object({
    mode: z.literal('email_otp'),
    email: z.string().trim().email().max(150),
    code: z.string().trim().regex(/^\d{6}$/, '6-digit reset code is required'),
    newPassword: z.string().min(8).max(128),
  }),
]);

const doctorResetAssistantPasswordSchema = z.object({
  newPassword: z.string().min(8).max(128),
});

// ============================================================================
// Health Check
// ============================================================================
app.get('/api/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({
      ok: true,
      service: 'masud-homeo-chamber',
      storage: isEphemeralStorage ? 'ephemeral-tmp' : 'persistent-disk',
    });
  } catch {
    res.status(503).json({ ok: false, error: 'Database unavailable' });
  }
});

// ============================================================================
// Auth Routes (Clean Sign In + 1 Doctor / 1 Assistant Registration)
// ============================================================================
app.get('/api/auth/status', (_req, res) => {
  const initialized = isClinicInitialized();
  const assistantRow = db
    .prepare("SELECT COUNT(*) as count FROM staff_users WHERE role = 'receptionist'")
    .get() as { count: number };

  const settings = db
    .prepare('SELECT chamber_name, chamber_name_bn, doctor_name, doctor_name_bn, qualifications FROM settings LIMIT 1')
    .get() as
    | {
        chamber_name: string;
        chamber_name_bn: string;
        doctor_name: string;
        doctor_name_bn: string;
        qualifications: string;
      }
    | undefined;

  res.json({
    initialized,
    hasDoctor: initialized,
    hasAssistant: assistantRow.count > 0,
    emailResetEnabled: isEmailDeliveryConfigured(),
    chamber: settings ?? {
      chamber_name: 'Masud Homeo Chamber',
      chamber_name_bn: 'মাসুদ হোমিও চেম্বার',
      doctor_name: 'Dr. Mazharul Islam Masud',
      doctor_name_bn: 'ডা. মাজহারুল ইসলাম মাসুদ',
      qualifications: 'DHMS (Dhaka), BHMS',
    },
  });
});

// Doctor Registration (strictly limited to 1 primary Doctor; signs in immediately)
app.post('/api/auth/register-doctor', (req, res) => {
  const rateKey = `docreg:${req.ip || 'unknown'}`;
  const limit = getRateLimitStatus(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many registration attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  const parsed = registerDoctorSchema.safeParse(req.body);
  if (!parsed.success) {
    recordFailedLogin(rateKey);
    res.status(400).json({ error: 'Please provide valid doctor name, email, and password (min 8 chars).' });
    return;
  }

  const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
  const envDoctorPassword = process.env.DOCTOR_PASSWORD?.trim();
  if (envDoctorEmail && envDoctorPassword) {
    res.status(409).json({ error: 'Doctor account is managed by server environment credentials.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const newDoctorId = crypto.randomUUID();
  const newHash = hashPassword(parsed.data.password);
  const recoveryKey = generateRecoveryKey();
  const recoveryKeyHash = hashPassword(normalizeRecoveryKey(recoveryKey));

  try {
    const tx = db.transaction(() => {
      const existingDoctor = db
        .prepare("SELECT id FROM staff_users WHERE role = 'doctor' LIMIT 1")
        .get() as { id: string } | undefined;

      if (existingDoctor) {
        throw new Error('DOCTOR_ALREADY_EXISTS');
      }

      const emailOwner = db
        .prepare('SELECT id FROM staff_users WHERE email = ?')
        .get(normalizedEmail);
      if (emailOwner) {
        throw new Error('EMAIL_EXISTS');
      }

      db.prepare(
        "INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified, email_verified_at, recovery_key_hash) VALUES (?, ?, ?, ?, ?, 1, 1, datetime('now'), ?)"
      ).run(newDoctorId, normalizedEmail, parsed.data.fullName, 'doctor', newHash, recoveryKeyHash);

      writeAuditLog({
        actorId: newDoctorId,
        actorEmail: normalizedEmail,
        actorRole: 'doctor',
        action: 'DOCTOR_REGISTERED',
        tableName: 'staff_users',
        recordId: newDoctorId,
        newData: { email: normalizedEmail, full_name: parsed.data.fullName, role: 'doctor' },
        ipAddress: req.ip,
      });
    });

    tx();
  } catch (err) {
    recordFailedLogin(rateKey);
    if (err instanceof Error) {
      if (err.message === 'DOCTOR_ALREADY_EXISTS') {
        res.status(409).json({ error: 'Doctor account is already registered. Please sign in.' });
        return;
      }
      if (err.message === 'EMAIL_EXISTS') {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
    }
    res.status(500).json({ error: 'Unable to complete doctor registration.' });
    return;
  }

  clearFailedLogins(rateKey);
  const user: AuthUser = {
    id: newDoctorId,
    email: normalizedEmail,
    fullName: parsed.data.fullName,
    role: 'doctor',
  };
  const token = signSessionToken(user);
  setSessionCookie(res, token);
  res.status(201).json({ token, user, recoveryKey });
});

// Assistant Registration (strictly limited to 1 Assistant; signs in immediately)
app.post('/api/auth/register-assistant', (req, res) => {
  if (!isClinicInitialized()) {
    res.status(400).json({ error: 'Doctor account must be registered first.' });
    return;
  }

  const rateKey = `reg:${req.ip || 'unknown'}`;
  const limit = getRateLimitStatus(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many registration attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  const parsed = registerAssistantSchema.safeParse(req.body);
  if (!parsed.success) {
    recordFailedLogin(rateKey);
    res.status(400).json({ error: 'Please provide valid assistant name, email, and password (min 8 chars).' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
  if (envDoctorEmail && normalizedEmail === envDoctorEmail) {
    recordFailedLogin(rateKey);
    res.status(409).json({ error: 'This email is reserved for the Doctor account.' });
    return;
  }

  const assistantId = crypto.randomUUID();
  const hash = hashPassword(parsed.data.password);
  const recoveryKey = generateRecoveryKey();
  const recoveryKeyHash = hashPassword(normalizeRecoveryKey(recoveryKey));

  try {
    const registerTx = db.transaction(() => {
      const assistantCount = (
        db.prepare("SELECT COUNT(*) as count FROM staff_users WHERE role = 'receptionist'").get() as { count: number }
      ).count;
      if (assistantCount >= 1) {
        throw new Error('ASSISTANT_LIMIT_REACHED');
      }

      const existing = db.prepare('SELECT id FROM staff_users WHERE email = ?').get(normalizedEmail);
      if (existing) {
        throw new Error('EMAIL_EXISTS');
      }

      db.prepare(
        "INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified, email_verified_at, recovery_key_hash) VALUES (?, ?, ?, ?, ?, 1, 1, datetime('now'), ?)"
      ).run(assistantId, normalizedEmail, parsed.data.fullName, 'receptionist', hash, recoveryKeyHash);

      writeAuditLog({
        actorId: assistantId,
        actorEmail: normalizedEmail,
        actorRole: 'receptionist',
        action: 'ASSISTANT_REGISTERED',
        tableName: 'staff_users',
        recordId: assistantId,
        newData: { email: normalizedEmail, role: 'receptionist' },
        ipAddress: req.ip,
      });
    });

    registerTx();
  } catch (err) {
    recordFailedLogin(rateKey);
    if (err instanceof Error && err.message === 'ASSISTANT_LIMIT_REACHED') {
      res.status(409).json({ error: 'Assistant account is already registered. Please sign in.' });
      return;
    }
    if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Unable to complete assistant registration.' });
    return;
  }

  clearFailedLogins(rateKey);
  const user: AuthUser = {
    id: assistantId,
    email: normalizedEmail,
    fullName: parsed.data.fullName,
    role: 'receptionist',
  };
  const token = signSessionToken(user);
  setSessionCookie(res, token);
  res.status(201).json({ token, user, recoveryKey });
});

app.post('/api/auth/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const rateKey = `${req.ip || 'unknown'}:${normalizedEmail}`;
  const limit = getRateLimitStatus(rateKey);

  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many failed login attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
      retryAfterSeconds: limit.retryAfterSeconds,
    });
    return;
  }

  // Check authoritative env Doctor credentials first if configured
  const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
  const envDoctorPassword = process.env.DOCTOR_PASSWORD;
  if (envDoctorEmail && envDoctorPassword && normalizedEmail === envDoctorEmail) {
    const inputBuf = Buffer.from(parsed.data.password);
    const envBuf = Buffer.from(envDoctorPassword);
    const match = inputBuf.length === envBuf.length && crypto.timingSafeEqual(inputBuf, envBuf);
    if (!match) {
      recordFailedLogin(rateKey);
      writeAuditLog({
        actorEmail: normalizedEmail,
        action: 'LOGIN_FAILED',
        tableName: 'staff_users',
        recordId: 'env-doctor',
        ipAddress: req.ip,
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    clearFailedLogins(rateKey);
    const user: AuthUser = {
      id: 'env-doctor',
      email: envDoctorEmail,
      fullName: 'Dr. Mazharul Islam Masud',
      role: 'doctor',
    };
    const token = signSessionToken(user);
    writeAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'LOGIN_SUCCESS',
      tableName: 'staff_users',
      recordId: user.id,
      ipAddress: req.ip,
    });
    setSessionCookie(res, token);
    res.json({ token, user });
    return;
  }

  const row = db
    .prepare('SELECT id, email, full_name, role, password_hash, is_active FROM staff_users WHERE email = ?')
    .get(normalizedEmail) as
    | {
        id: string;
        email: string;
        full_name: string;
        role: 'doctor' | 'receptionist';
        password_hash: string;
        is_active: number;
      }
    | undefined;

  if (!row || row.is_active !== 1 || !verifyPassword(parsed.data.password, row.password_hash)) {
    recordFailedLogin(rateKey);
    writeAuditLog({
      actorEmail: normalizedEmail,
      action: 'LOGIN_FAILED',
      tableName: 'staff_users',
      recordId: row?.id ?? 'unknown',
      ipAddress: req.ip,
    });
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  clearFailedLogins(rateKey);
  const user: AuthUser = {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
  };
  const token = signSessionToken(user);
  writeAuditLog({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'LOGIN_SUCCESS',
    tableName: 'staff_users',
    recordId: user.id,
    ipAddress: req.ip,
  });
  setSessionCookie(res, token);
  res.json({ token, user });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Current password and a new password (min 8 characters) are required.' });
    return;
  }

  if (!req.user || req.user.id === 'env-doctor') {
    res.status(400).json({ error: 'Password change is not available for environment-managed credentials.' });
    return;
  }

  const row = db
    .prepare('SELECT id, password_hash FROM staff_users WHERE id = ?')
    .get(req.user.id) as { id: string; password_hash: string } | undefined;

  if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const newHash = hashPassword(parsed.data.newPassword);
  db.prepare("UPDATE staff_users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
    newHash,
    row.id
  );

  writeAuditLog({
    actorId: req.user.id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'PASSWORD_CHANGED',
    tableName: 'staff_users',
    recordId: req.user.id,
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

app.post('/api/auth/recovery-key/regenerate', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!req.user || req.user.id === 'env-doctor') {
    res.status(400).json({ error: 'Recovery key generation is not available for environment-managed credentials.' });
    return;
  }

  const recoveryKey = generateRecoveryKey();
  const recoveryKeyHash = hashPassword(normalizeRecoveryKey(recoveryKey));
  const result = db
    .prepare("UPDATE staff_users SET recovery_key_hash = ?, updated_at = datetime('now') WHERE id = ? AND is_active = 1")
    .run(recoveryKeyHash, req.user.id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Active account not found.' });
    return;
  }

  writeAuditLog({
    actorId: req.user.id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'RECOVERY_KEY_REGENERATED',
    tableName: 'staff_users',
    recordId: req.user.id,
    ipAddress: req.ip,
  });

  res.json({ recoveryKey });
});

app.post('/api/auth/forgot-password', async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  if (!isEmailDeliveryConfigured()) {
    res.status(400).json({ error: 'Email delivery is not configured on this server. Use your Recovery Key instead.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const rateKey = `forgot:${req.ip || 'unknown'}:${normalizedEmail}`;
  const limit = getRateLimitStatus(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many reset requests. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }
  recordFailedLogin(rateKey);

  const genericMessage = 'If an active account matches that email, a 6-digit reset code has been sent.';

  const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
  const envDoctorPassword = process.env.DOCTOR_PASSWORD?.trim();
  if (envDoctorEmail && envDoctorPassword && normalizedEmail === envDoctorEmail) {
    res.json({ ok: true, message: genericMessage });
    return;
  }

  const userRow = db
    .prepare('SELECT id, email, full_name, role, is_active FROM staff_users WHERE email = ?')
    .get(normalizedEmail) as
    | { id: string; email: string; full_name: string; role: 'doctor' | 'receptionist'; is_active: number }
    | undefined;

  if (userRow && userRow.is_active === 1) {
    const code = generateResetOtp();
    const codeHash = hashOtpCode(code, userRow.id);
    const expiresAt = Date.now() + 10 * 60 * 1000;

    db.transaction(() => {
      db.prepare("DELETE FROM email_verification_codes WHERE user_id = ? AND purpose = 'password_reset'").run(
        userRow.id
      );
      db.prepare(
        "INSERT INTO email_verification_codes (id, user_id, email, purpose, code_hash, attempts, expires_at) VALUES (?, ?, ?, 'password_reset', ?, 0, ?)"
      ).run(crypto.randomUUID(), userRow.id, userRow.email, codeHash, expiresAt);
    })();

    try {
      await sendPasswordResetEmail(userRow.email, userRow.full_name, code);
      writeAuditLog({
        actorId: userRow.id,
        actorEmail: userRow.email,
        actorRole: userRow.role,
        action: 'PASSWORD_RESET_OTP_SENT',
        tableName: 'staff_users',
        recordId: userRow.id,
        ipAddress: req.ip,
      });
    } catch {
      res.status(502).json({ error: 'Could not send reset email right now. Try your Recovery Key instead.' });
      return;
    }
  }

  res.json({ ok: true, message: genericMessage });
});

app.post('/api/auth/reset-password', (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password reset request.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const rateKey = `reset:${req.ip || 'unknown'}:${normalizedEmail}`;
  const limit = getRateLimitStatus(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many reset attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
  const envDoctorPassword = process.env.DOCTOR_PASSWORD?.trim();
  if (envDoctorEmail && envDoctorPassword && normalizedEmail === envDoctorEmail) {
    res.status(400).json({ error: 'Environment-managed doctor password must be updated in server settings.' });
    return;
  }

  const userRow = db
    .prepare('SELECT id, email, full_name, role, is_active, recovery_key_hash FROM staff_users WHERE email = ?')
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

  if (!userRow || userRow.is_active !== 1) {
    recordFailedLogin(rateKey);
    res.status(400).json({
      error:
        parsed.data.mode === 'recovery_key'
          ? 'Invalid email or recovery key.'
          : 'Invalid or expired reset code.',
    });
    return;
  }

  if (parsed.data.mode === 'recovery_key') {
    const normalizedInputKey = normalizeRecoveryKey(parsed.data.recoveryKey);
    const matchesPersonalKey =
      Boolean(userRow.recovery_key_hash) && verifyPassword(normalizedInputKey, userRow.recovery_key_hash!);
    const matchesEnvKey = userRow.role === 'doctor' && verifyEnvRecoveryKey(parsed.data.recoveryKey);

    if (!matchesPersonalKey && !matchesEnvKey) {
      recordFailedLogin(rateKey);
      writeAuditLog({
        actorId: userRow.id,
        actorEmail: userRow.email,
        actorRole: userRow.role,
        action: 'PASSWORD_RESET_FAILED',
        tableName: 'staff_users',
        recordId: userRow.id,
        ipAddress: req.ip,
      });
      res.status(400).json({ error: 'Invalid email or recovery key.' });
      return;
    }
  } else {
    const otpRow = db
      .prepare(
        "SELECT id, code_hash, attempts, expires_at FROM email_verification_codes WHERE user_id = ? AND purpose = 'password_reset' ORDER BY created_at DESC LIMIT 1"
      )
      .get(userRow.id) as
      | { id: string; code_hash: string; attempts: number; expires_at: number }
      | undefined;

    if (!otpRow || Date.now() > otpRow.expires_at || otpRow.attempts >= 5) {
      recordFailedLogin(rateKey);
      res.status(400).json({ error: 'Reset code expired or too many attempts. Request a new code.' });
      return;
    }

    if (!verifyOtpCode(parsed.data.code, userRow.id, otpRow.code_hash)) {
      db.prepare('UPDATE email_verification_codes SET attempts = attempts + 1 WHERE id = ?').run(otpRow.id);
      recordFailedLogin(rateKey);
      res.status(400).json({ error: 'Invalid 6-digit reset code.' });
      return;
    }

    db.prepare("DELETE FROM email_verification_codes WHERE user_id = ? AND purpose = 'password_reset'").run(
      userRow.id
    );
  }

  const newPasswordHash = hashPassword(parsed.data.newPassword);
  let issuedRecoveryKey: string | undefined;
  let recoveryKeyHashToSave = userRow.recovery_key_hash;

  if (!recoveryKeyHashToSave) {
    issuedRecoveryKey = generateRecoveryKey();
    recoveryKeyHashToSave = hashPassword(normalizeRecoveryKey(issuedRecoveryKey));
  }

  db.prepare(
    "UPDATE staff_users SET password_hash = ?, recovery_key_hash = ?, updated_at = datetime('now') WHERE id = ?"
  ).run(newPasswordHash, recoveryKeyHashToSave, userRow.id);

  clearFailedLogins(rateKey);
  writeAuditLog({
    actorId: userRow.id,
    actorEmail: userRow.email,
    actorRole: userRow.role,
    action: parsed.data.mode === 'recovery_key' ? 'PASSWORD_RESET_BY_RECOVERY_KEY' : 'PASSWORD_RESET_BY_OTP',
    tableName: 'staff_users',
    recordId: userRow.id,
    ipAddress: req.ip,
  });

  const user: AuthUser = {
    id: userRow.id,
    email: userRow.email,
    fullName: userRow.full_name,
    role: userRow.role,
  };
  const token = signSessionToken(user);
  setSessionCookie(res, token);
  res.json({
    token,
    user,
    ...(issuedRecoveryKey ? { recoveryKey: issuedRecoveryKey } : {}),
  });
});

app.post('/api/auth/logout', (req, res) => {
  const auth = extractAuthFromRequest(req);
  if (auth?.viaCookie && !isCsrfSafeForCookieAuth(req)) {
    res.status(403).json({ error: 'CSRF check failed for cookie session.' });
    return;
  }
  if (auth?.user) {
    writeAuditLog({
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      action: 'LOGOUT',
      tableName: 'staff_users',
      recordId: auth.user.id,
      ipAddress: req.ip,
    });
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

// Doctor-only Staff Management (to create/manage Receptionist account)
app.get('/api/auth/staff', requireAuth, requireRole('doctor'), (_req, res) => {
  const staff = db
    .prepare('SELECT id, email, full_name, role, is_active, email_verified, created_at FROM staff_users ORDER BY created_at ASC')
    .all();
  res.json({ staff });
});

app.post('/api/auth/staff', requireAuth, requireRole('doctor'), (req: AuthenticatedRequest, res) => {
  const parsed = createStaffSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid assistant details (password min 8 chars).' });
    return;
  }

  const assistantCount = (
    db.prepare("SELECT COUNT(*) as count FROM staff_users WHERE role = 'receptionist'").get() as { count: number }
  ).count;
  if (assistantCount >= 1) {
    res.status(409).json({ error: 'Only one assistant account is allowed. Remove the existing assistant first.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const existing = db.prepare('SELECT id FROM staff_users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const id = crypto.randomUUID();
  const hash = hashPassword(parsed.data.password);
  const recoveryKey = generateRecoveryKey();
  const recoveryKeyHash = hashPassword(normalizeRecoveryKey(recoveryKey));
  db.prepare(
    "INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified, email_verified_at, recovery_key_hash) VALUES (?, ?, ?, ?, ?, 1, 1, datetime('now'), ?)"
  ).run(id, normalizedEmail, parsed.data.fullName, 'receptionist', hash, recoveryKeyHash);

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'USER_CREATED',
    tableName: 'staff_users',
    recordId: id,
    newData: { email: normalizedEmail, role: 'receptionist' },
    ipAddress: req.ip,
  });

  res.status(201).json({
    staff: {
      id,
      email: normalizedEmail,
      full_name: parsed.data.fullName,
      role: 'receptionist',
      is_active: 1,
      email_verified: 1,
    },
    recoveryKey,
  });
});

app.patch('/api/auth/staff/:id', requireAuth, requireRole('doctor'), (req: AuthenticatedRequest, res) => {
  const parsed = toggleStaffSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status payload.' });
    return;
  }
  const targetId = req.params.id;
  const target = db
    .prepare('SELECT id, role, email FROM staff_users WHERE id = ?')
    .get(targetId) as { id: string; role: string; email: string } | undefined;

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
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: parsed.data.isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
    tableName: 'staff_users',
    recordId: targetId,
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

app.delete('/api/auth/staff/:id', requireAuth, requireRole('doctor'), (req: AuthenticatedRequest, res) => {
  const targetId = req.params.id;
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
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'ASSISTANT_REMOVED',
    tableName: 'staff_users',
    recordId: targetId,
    oldData: { email: target.email, full_name: target.full_name, role: target.role },
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

app.post('/api/auth/staff/:id/reset-password', requireAuth, requireRole('doctor'), (req: AuthenticatedRequest, res) => {
  const parsed = doctorResetAssistantPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }

  const targetId = req.params.id;
  const target = db
    .prepare('SELECT id, role, email FROM staff_users WHERE id = ?')
    .get(targetId) as { id: string; role: string; email: string } | undefined;

  if (!target) {
    res.status(404).json({ error: 'Assistant account not found.' });
    return;
  }
  if (target.role !== 'receptionist') {
    res.status(400).json({ error: 'Only the assistant password can be reset here.' });
    return;
  }

  const newHash = hashPassword(parsed.data.newPassword);
  db.prepare("UPDATE staff_users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
    newHash,
    targetId
  );

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'ASSISTANT_PASSWORD_RESET',
    tableName: 'staff_users',
    recordId: targetId,
    newData: { email: target.email },
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

// ============================================================================
// Patients, Search, Queue, Case History, Prescriptions, Payments & Reports
// ============================================================================
app.use('/api', patientsRouter);
app.use('/api', prescriptionsRouter);
app.use('/api', paymentsRouter);
app.use('/api', reportsAndSettingsRouter);

// ============================================================================
// Chamber Summary Endpoint
// ============================================================================
app.get('/api/chamber/summary', requireAuth, (req: AuthenticatedRequest, res) => {
  const today = getClinicTodayDate();
  const totalPatients = (
    db.prepare('SELECT COUNT(*) as count FROM patients WHERE deleted_at IS NULL').get() as { count: number }
  ).count;
  const todayQueue = (
    db
      .prepare(
        'SELECT COUNT(*) as count FROM visits v JOIN patients p ON p.id = v.patient_id WHERE v.visit_date = ? AND p.deleted_at IS NULL'
      )
      .get(today) as { count: number }
  ).count;
  const remediesCount = (
    db.prepare('SELECT COUNT(*) as count FROM remedies').get() as { count: number }
  ).count;
  const chamber = db
    .prepare(
      'SELECT chamber_name, chamber_name_bn, doctor_name, doctor_name_bn, qualifications, chamber_address, chamber_phone FROM settings LIMIT 1'
    )
    .get();

  res.json({
    role: req.user?.role,
    chamber,
    counts: {
      patients: totalPatients,
      todayQueue,
      remedies: remediesCount,
    },
  });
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
