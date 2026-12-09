import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  clearFailedLogins,
  generateVerificationCode,
  getRateLimitStatus,
  hashPassword,
  hashVerificationCode,
  isClinicInitialized,
  recordFailedLogin,
  requireAuth,
  requireRole,
  signSessionToken,
  verifyPassword,
  verifyVerificationCodeHash,
  type AuthenticatedRequest,
  type AuthUser,
  type VerificationPurpose,
} from './server/auth.ts';
import { db, initDatabase, writeAuditLog } from './server/db.ts';
import { isEmailProviderConfigured, sendVerificationEmail } from './server/mailer.ts';
import { patientsRouter } from './server/routes/patients.ts';
import { paymentsRouter } from './server/routes/payments.ts';
import { prescriptionsRouter } from './server/routes/prescriptions.ts';
import { reportsAndSettingsRouter } from './server/routes/reportsAndSettings.ts';

initDatabase();

const app = express();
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
const setupSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(128),
  receptionistName: z.string().trim().max(100).optional(),
  receptionistEmail: z.string().trim().email().max(150).optional().or(z.literal('')),
  receptionistPassword: z.string().min(8).max(128).optional().or(z.literal('')),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(150),
  password: z.string().min(1).max(128),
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

const registerDoctorSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(128),
  currentDoctorPassword: z.string().max(128).optional(),
});

const verifyEmailSchema = z.object({
  email: z.string().trim().email().max(150),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
});

const resendVerificationSchema = z.object({
  email: z.string().trim().email().max(150),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(150),
});

const resetPasswordSchema = z.object({
  email: z.string().trim().email().max(150),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit reset code.'),
  newPassword: z.string().min(8).max(128),
});

function maskEmail(email: string): string {
  const atIdx = email.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

const VERIFICATION_TTL_MS = 15 * 60 * 1000;

async function issueEmailVerification(params: {
  userId: string;
  email: string;
  fullName: string;
  role: 'doctor' | 'receptionist';
  purpose?: VerificationPurpose;
}): Promise<{ deliveryMode: 'email' | 'preview'; previewCode?: string }> {
  const purpose: VerificationPurpose = params.purpose ?? 'email_verify';
  const code = generateVerificationCode();
  const codeHash = hashVerificationCode(params.email, code, purpose);
  const expiresAt = Date.now() + VERIFICATION_TTL_MS;

  const replaceCodeTx = db.transaction(() => {
    db.prepare('DELETE FROM email_verification_codes WHERE user_id = ? AND purpose = ?').run(
      params.userId,
      purpose
    );
    db.prepare(
      'INSERT INTO email_verification_codes (id, user_id, email, purpose, code_hash, attempts, expires_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
    ).run(crypto.randomUUID(), params.userId, params.email, purpose, codeHash, expiresAt);
  });
  replaceCodeTx();

  return sendVerificationEmail({
    to: params.email,
    fullName: params.fullName,
    roleLabel: params.role === 'doctor' ? 'Doctor' : 'Assistant',
    code,
    expiresMinutes: 15,
    purpose,
  });
}

// ============================================================================
// Health Check
// ============================================================================
app.get('/api/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({
      ok: true,
      service: 'masud-homeo-chamber',
      emailProviderConfigured: isEmailProviderConfigured(),
    });
  } catch {
    res.status(503).json({ ok: false, error: 'Database unavailable' });
  }
});

// ============================================================================
// Auth Routes
// ============================================================================
app.get('/api/auth/status', (_req, res) => {
  const initialized = isClinicInitialized();
  const verifiedAssistantRow = db
    .prepare(
      "SELECT email FROM staff_users WHERE role = 'receptionist' AND email_verified = 1 ORDER BY created_at ASC LIMIT 1"
    )
    .get() as { email: string } | undefined;
  const pendingAssistantRow = db
    .prepare(
      "SELECT email FROM staff_users WHERE role = 'receptionist' AND email_verified = 0 ORDER BY created_at ASC LIMIT 1"
    )
    .get() as { email: string } | undefined;
  const verifiedDoctorRow = db
    .prepare(
      "SELECT email FROM staff_users WHERE role = 'doctor' AND is_active = 1 AND email_verified = 1 ORDER BY created_at ASC LIMIT 1"
    )
    .get() as { email: string } | undefined;
  const pendingDoctorRow = db
    .prepare(
      "SELECT email FROM staff_users WHERE role = 'doctor' AND is_active = 1 AND email_verified = 0 ORDER BY created_at ASC LIMIT 1"
    )
    .get() as { email: string } | undefined;

  const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
  const envDoctorPassword = process.env.DOCTOR_PASSWORD?.trim();
  const doctorEmailSource = envDoctorEmail && envDoctorPassword ? envDoctorEmail : verifiedDoctorRow?.email;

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
    hasPendingDoctor: !initialized && Boolean(pendingDoctorRow),
    hasAssistant: Boolean(verifiedAssistantRow),
    hasPendingAssistant: !verifiedAssistantRow && Boolean(pendingAssistantRow),
    doctorEmailHint: doctorEmailSource ? maskEmail(doctorEmailSource) : null,
    assistantEmailHint: verifiedAssistantRow ? maskEmail(verifiedAssistantRow.email) : null,
    emailProviderConfigured: isEmailProviderConfigured(),
    chamber: settings ?? {
      chamber_name: 'Masud Homeo Chamber',
      chamber_name_bn: 'মাসুদ হোমিও চেম্বার',
      doctor_name: 'Dr. Mazharul Islam Masud',
      doctor_name_bn: 'ডা. মাজহারুল ইসলাম মাসুদ',
      qualifications: 'DHMS (Dhaka), BHMS',
    },
  });
});

// Doctor Registration on Login Page (creates primary doctor when uninitialized or pending verification, or replaces single verified doctor with current password verification)
app.post('/api/auth/register-doctor', async (req, res) => {
  if (process.env.NODE_ENV === 'production' && !isEmailProviderConfigured()) {
    res.status(503).json({
      error: 'Email verification service is not configured. Please set RESEND_API_KEY or SMTP settings.',
    });
    return;
  }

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
  let wasReplacement = false;

  try {
    const tx = db.transaction(() => {
      const existingDoctor = db
        .prepare(
          "SELECT id, email, full_name, password_hash, email_verified FROM staff_users WHERE role = 'doctor' ORDER BY created_at ASC LIMIT 1"
        )
        .get() as
        | { id: string; email: string; full_name: string; password_hash: string; email_verified: number }
        | undefined;

      const emailOwner = db
        .prepare('SELECT id, role FROM staff_users WHERE email = ?')
        .get(normalizedEmail) as { id: string; role: string } | undefined;

      if (emailOwner && emailOwner.role !== 'doctor') {
        throw new Error('EMAIL_USED_BY_ASSISTANT');
      }

      if (!existingDoctor) {
        db.prepare(
          'INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified) VALUES (?, ?, ?, ?, ?, 1, 0)'
        ).run(newDoctorId, normalizedEmail, parsed.data.fullName, 'doctor', newHash);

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
      } else if (existingDoctor.email_verified !== 1) {
        // Unverified pending doctor draft can be cleanly replaced before ownership is verified
        db.prepare('DELETE FROM email_verification_codes WHERE user_id = ?').run(existingDoctor.id);
        db.prepare(
          "UPDATE staff_users SET id = ?, email = ?, full_name = ?, password_hash = ?, is_active = 1, email_verified = 0, email_verified_at = NULL, updated_at = datetime('now') WHERE id = ?"
        ).run(newDoctorId, normalizedEmail, parsed.data.fullName, newHash, existingDoctor.id);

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
      } else {
        wasReplacement = true;
        const currentPass = parsed.data.currentDoctorPassword ?? '';
        if (!currentPass) {
          throw new Error('CURRENT_PASSWORD_REQUIRED');
        }
        if (!verifyPassword(currentPass, existingDoctor.password_hash)) {
          throw new Error('INVALID_CURRENT_PASSWORD');
        }

        db.prepare('DELETE FROM email_verification_codes WHERE user_id = ?').run(existingDoctor.id);
        // Rotate ID and reset email_verified so older tokens are invalidated immediately and new email must be verified
        db.prepare(
          "UPDATE staff_users SET id = ?, email = ?, full_name = ?, password_hash = ?, is_active = 1, email_verified = 0, email_verified_at = NULL, updated_at = datetime('now') WHERE id = ?"
        ).run(newDoctorId, normalizedEmail, parsed.data.fullName, newHash, existingDoctor.id);

        writeAuditLog({
          actorId: newDoctorId,
          actorEmail: normalizedEmail,
          actorRole: 'doctor',
          action: 'DOCTOR_ACCOUNT_REPLACED',
          tableName: 'staff_users',
          recordId: newDoctorId,
          oldData: { email: existingDoctor.email, full_name: existingDoctor.full_name },
          newData: { email: normalizedEmail, full_name: parsed.data.fullName },
          ipAddress: req.ip,
        });
      }
    });

    tx();
  } catch (err) {
    recordFailedLogin(rateKey);
    if (err instanceof Error) {
      if (err.message === 'EMAIL_USED_BY_ASSISTANT') {
        res.status(409).json({ error: 'This email is already assigned to the assistant account.' });
        return;
      }
      if (err.message === 'CURRENT_PASSWORD_REQUIRED') {
        res.status(401).json({ error: 'Current doctor password is required to register or replace the doctor account.' });
        return;
      }
      if (err.message === 'INVALID_CURRENT_PASSWORD') {
        writeAuditLog({
          actorEmail: normalizedEmail,
          action: 'DOCTOR_REASSIGN_FAILED',
          tableName: 'staff_users',
          recordId: 'doctor',
          ipAddress: req.ip,
        });
        res.status(401).json({ error: 'Current doctor password is incorrect.' });
        return;
      }
    }
    res.status(500).json({ error: 'Unable to complete doctor registration.' });
    return;
  }

  clearFailedLogins(rateKey);
  try {
    const verif = await issueEmailVerification({
      userId: newDoctorId,
      email: normalizedEmail,
      fullName: parsed.data.fullName,
      role: 'doctor',
    });

    res.status(wasReplacement ? 200 : 201).json({
      requiresVerification: true,
      email: normalizedEmail,
      deliveryMode: verif.deliveryMode,
      ...(verif.previewCode ? { previewCode: verif.previewCode } : {}),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Could not send verification email.',
    });
  }
});

// Assistant-only public registration (strictly limited to ONE assistant; requires email verification before login)
app.post('/api/auth/register-assistant', async (req, res) => {
  if (!isClinicInitialized()) {
    res.status(400).json({ error: 'Chamber doctor setup must be completed first.' });
    return;
  }

  if (process.env.NODE_ENV === 'production' && !isEmailProviderConfigured()) {
    res.status(503).json({
      error: 'Email verification service is not configured. Please set RESEND_API_KEY or SMTP settings.',
    });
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

  try {
    const registerTx = db.transaction(() => {
      const existingAssistant = db
        .prepare("SELECT id, email_verified FROM staff_users WHERE role = 'receptionist' ORDER BY created_at ASC LIMIT 1")
        .get() as { id: string; email_verified: number } | undefined;

      if (existingAssistant && existingAssistant.email_verified === 1) {
        throw new Error('ASSISTANT_LIMIT_REACHED');
      }

      if (existingAssistant && existingAssistant.email_verified !== 1) {
        db.prepare('DELETE FROM email_verification_codes WHERE user_id = ?').run(existingAssistant.id);
        db.prepare('DELETE FROM staff_users WHERE id = ?').run(existingAssistant.id);
      }

      const existing = db.prepare('SELECT id FROM staff_users WHERE email = ?').get(normalizedEmail);
      if (existing) {
        throw new Error('EMAIL_EXISTS');
      }

      db.prepare(
        'INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified) VALUES (?, ?, ?, ?, ?, 1, 0)'
      ).run(assistantId, normalizedEmail, parsed.data.fullName, 'receptionist', hash);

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
      res.status(409).json({ error: 'Only one assistant account is allowed. Contact the doctor to manage access.' });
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
  try {
    const verif = await issueEmailVerification({
      userId: assistantId,
      email: normalizedEmail,
      fullName: parsed.data.fullName,
      role: 'receptionist',
    });

    res.status(201).json({
      requiresVerification: true,
      email: normalizedEmail,
      deliveryMode: verif.deliveryMode,
      ...(verif.previewCode ? { previewCode: verif.previewCode } : {}),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Could not send verification email.',
    });
  }
});

app.post('/api/auth/setup', async (req, res) => {
  if (isClinicInitialized()) {
    res.status(409).json({ error: 'Chamber doctor account is already configured.' });
    return;
  }

  if (process.env.NODE_ENV === 'production' && !isEmailProviderConfigured()) {
    res.status(503).json({
      error: 'Email verification service is not configured. Please set RESEND_API_KEY or SMTP settings.',
    });
    return;
  }

  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid account details (password min 8 chars).' });
    return;
  }

  const { fullName, email, password, receptionistName, receptionistEmail, receptionistPassword } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  if (receptionistEmail && receptionistEmail.toLowerCase() === normalizedEmail) {
    res.status(400).json({ error: 'Receptionist email must differ from Doctor email.' });
    return;
  }

  if (receptionistEmail && (!receptionistPassword || receptionistPassword.length < 8)) {
    res.status(400).json({ error: 'Receptionist password must be at least 8 characters.' });
    return;
  }

  const doctorId = crypto.randomUUID();
  const doctorHash = hashPassword(password);

  try {
    const runSetup = db.transaction(() => {
      const verifiedDoctorCount = (
        db
          .prepare("SELECT COUNT(*) as count FROM staff_users WHERE role = 'doctor' AND email_verified = 1")
          .get() as { count: number }
      ).count;
      if (verifiedDoctorCount > 0) {
        throw new Error('ALREADY_INITIALIZED');
      }

      // Clean up any unverified draft accounts from incomplete setups
      db.prepare("DELETE FROM staff_users WHERE role = 'doctor' AND email_verified = 0").run();

      db.prepare(
        'INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified) VALUES (?, ?, ?, ?, ?, 1, 0)'
      ).run(doctorId, normalizedEmail, fullName, 'doctor', doctorHash);

      writeAuditLog({
        actorId: doctorId,
        actorEmail: normalizedEmail,
        actorRole: 'doctor',
        action: 'SETUP_COMPLETED',
        tableName: 'staff_users',
        recordId: doctorId,
        newData: { email: normalizedEmail, role: 'doctor' },
        ipAddress: req.ip,
      });

      if (receptionistEmail && receptionistPassword) {
        const recId = crypto.randomUUID();
        const recHash = hashPassword(receptionistPassword);
        db.prepare(
          'INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified) VALUES (?, ?, ?, ?, ?, 1, 0)'
        ).run(
          recId,
          receptionistEmail.toLowerCase(),
          receptionistName?.trim() || 'Chamber Assistant',
          'receptionist',
          recHash
        );

        writeAuditLog({
          actorId: doctorId,
          actorEmail: normalizedEmail,
          actorRole: 'doctor',
          action: 'USER_CREATED',
          tableName: 'staff_users',
          recordId: recId,
          newData: { email: receptionistEmail.toLowerCase(), role: 'receptionist' },
          ipAddress: req.ip,
        });
      }
    });

    runSetup();
  } catch (err) {
    if (err instanceof Error && err.message === 'ALREADY_INITIALIZED') {
      res.status(409).json({ error: 'Chamber doctor account is already configured.' });
      return;
    }
    res.status(500).json({ error: 'Unable to initialize chamber account.' });
    return;
  }

  try {
    const verif = await issueEmailVerification({
      userId: doctorId,
      email: normalizedEmail,
      fullName,
      role: 'doctor',
    });

    res.status(201).json({
      requiresVerification: true,
      email: normalizedEmail,
      deliveryMode: verif.deliveryMode,
      ...(verif.previewCode ? { previewCode: verif.previewCode } : {}),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Could not send verification email.',
    });
  }
});

// Verify 6-digit email OTP and issue session token
app.post('/api/auth/verify-email', (req, res) => {
  const parsed = verifyEmailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email and 6-digit code are required.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const rateKey = `verify:${req.ip || 'unknown'}:${normalizedEmail}`;
  const limit = getRateLimitStatus(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many verification attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  const userRow = db
    .prepare('SELECT id, email, full_name, role, is_active FROM staff_users WHERE email = ?')
    .get(normalizedEmail) as
    | { id: string; email: string; full_name: string; role: 'doctor' | 'receptionist'; is_active: number }
    | undefined;

  if (!userRow || userRow.is_active !== 1) {
    recordFailedLogin(rateKey);
    res.status(400).json({ error: 'Invalid or expired verification code.' });
    return;
  }

  const codeRow = db
    .prepare(
      "SELECT id, code_hash, attempts, expires_at FROM email_verification_codes WHERE user_id = ? AND purpose = 'email_verify' ORDER BY created_at DESC LIMIT 1"
    )
    .get(userRow.id) as
    | { id: string; code_hash: string; attempts: number; expires_at: number }
    | undefined;

  if (!codeRow || Date.now() > codeRow.expires_at) {
    recordFailedLogin(rateKey);
    res.status(400).json({ error: 'Verification code has expired. Please request a new code.' });
    return;
  }

  if (codeRow.attempts >= 5) {
    recordFailedLogin(rateKey);
    db.prepare('DELETE FROM email_verification_codes WHERE id = ?').run(codeRow.id);
    res.status(429).json({ error: 'Too many invalid attempts. Please request a new verification code.' });
    return;
  }

  if (!verifyVerificationCodeHash(normalizedEmail, parsed.data.code, codeRow.code_hash, 'email_verify')) {
    recordFailedLogin(rateKey);
    db.prepare('UPDATE email_verification_codes SET attempts = attempts + 1 WHERE id = ?').run(codeRow.id);
    res.status(400).json({ error: 'Incorrect verification code. Please check and try again.' });
    return;
  }

  const verifyTx = db.transaction(() => {
    db.prepare(
      "UPDATE staff_users SET email_verified = 1, email_verified_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
    ).run(userRow.id);
    db.prepare("DELETE FROM email_verification_codes WHERE user_id = ? AND purpose = 'email_verify'").run(userRow.id);

    writeAuditLog({
      actorId: userRow.id,
      actorEmail: userRow.email,
      actorRole: userRow.role,
      action: 'EMAIL_VERIFIED',
      tableName: 'staff_users',
      recordId: userRow.id,
      ipAddress: req.ip,
    });
  });

  verifyTx();
  clearFailedLogins(rateKey);

  const user: AuthUser = {
    id: userRow.id,
    email: userRow.email,
    fullName: userRow.full_name,
    role: userRow.role,
  };
  const token = signSessionToken(user);
  res.json({ token, user });
});

// Resend 6-digit verification code (cooldown & rate limited, enumeration-safe message)
app.post('/api/auth/resend-verification', async (req, res) => {
  const parsed = resendVerificationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const rateKey = `resend:${req.ip || 'unknown'}:${normalizedEmail}`;
  const limit = getRateLimitStatus(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many resend requests. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  recordFailedLogin(rateKey);

  const userRow = db
    .prepare('SELECT id, email, full_name, role, is_active, email_verified FROM staff_users WHERE email = ?')
    .get(normalizedEmail) as
    | {
        id: string;
        email: string;
        full_name: string;
        role: 'doctor' | 'receptionist';
        is_active: number;
        email_verified: number;
      }
    | undefined;

  if (!userRow || userRow.is_active !== 1 || userRow.email_verified === 1) {
    res.json({
      ok: true,
      message: 'If an unverified active account exists for this email, a verification code has been sent.',
    });
    return;
  }

  try {
    const verif = await issueEmailVerification({
      userId: userRow.id,
      email: userRow.email,
      fullName: userRow.full_name,
      role: userRow.role,
      purpose: 'email_verify',
    });
    res.json({
      ok: true,
      deliveryMode: verif.deliveryMode,
      ...(verif.previewCode ? { previewCode: verif.previewCode } : {}),
      message: 'A new 6-digit verification code has been sent.',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Could not send verification email.',
    });
  }
});

// Forgot Password — sends a 6-digit reset OTP to the registered email (enumeration-safe)
app.post('/api/auth/forgot-password', async (req, res) => {
  if (process.env.NODE_ENV === 'production' && !isEmailProviderConfigured()) {
    res.status(503).json({
      error: 'Email service is not configured. Please set RESEND_API_KEY or SMTP settings.',
    });
    return;
  }

  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const rateKey = `forgot:${req.ip || 'unknown'}:${normalizedEmail}`;
  const limit = getRateLimitStatus(rateKey);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({
      error: `Too many password reset requests. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`,
    });
    return;
  }

  recordFailedLogin(rateKey);

  const envDoctorEmail = process.env.DOCTOR_EMAIL?.trim().toLowerCase();
  const envDoctorPassword = process.env.DOCTOR_PASSWORD?.trim();
  if (envDoctorEmail && envDoctorPassword && normalizedEmail === envDoctorEmail) {
    res.status(400).json({ error: 'Environment-managed doctor password must be updated in server settings.' });
    return;
  }

  const userRow = db
    .prepare('SELECT id, email, full_name, role, is_active FROM staff_users WHERE email = ?')
    .get(normalizedEmail) as
    | { id: string; email: string; full_name: string; role: 'doctor' | 'receptionist'; is_active: number }
    | undefined;

  if (!userRow || userRow.is_active !== 1) {
    res.json({
      ok: true,
      message: 'If an active account exists for this email, a 6-digit reset code has been sent.',
    });
    return;
  }

  try {
    const verif = await issueEmailVerification({
      userId: userRow.id,
      email: userRow.email,
      fullName: userRow.full_name,
      role: userRow.role,
      purpose: 'password_reset',
    });

    writeAuditLog({
      actorId: userRow.id,
      actorEmail: userRow.email,
      actorRole: userRow.role,
      action: 'PASSWORD_RESET_REQUESTED',
      tableName: 'staff_users',
      recordId: userRow.id,
      ipAddress: req.ip,
    });

    res.json({
      ok: true,
      email: userRow.email,
      deliveryMode: verif.deliveryMode,
      ...(verif.previewCode ? { previewCode: verif.previewCode } : {}),
      message: 'If an active account exists for this email, a 6-digit reset code has been sent.',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Could not send password reset email.',
    });
  }
});

// Reset Password — verifies 6-digit password reset OTP, updates scrypt password hash, verifies email, and signs in
app.post('/api/auth/reset-password', (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email, 6-digit code, and new password (min 8 chars) are required.' });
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

  const userRow = db
    .prepare('SELECT id, email, full_name, role, is_active FROM staff_users WHERE email = ?')
    .get(normalizedEmail) as
    | { id: string; email: string; full_name: string; role: 'doctor' | 'receptionist'; is_active: number }
    | undefined;

  if (!userRow || userRow.is_active !== 1) {
    recordFailedLogin(rateKey);
    res.status(400).json({ error: 'Invalid or expired reset code.' });
    return;
  }

  const codeRow = db
    .prepare(
      "SELECT id, code_hash, attempts, expires_at FROM email_verification_codes WHERE user_id = ? AND purpose = 'password_reset' ORDER BY created_at DESC LIMIT 1"
    )
    .get(userRow.id) as
    | { id: string; code_hash: string; attempts: number; expires_at: number }
    | undefined;

  if (!codeRow || Date.now() > codeRow.expires_at) {
    recordFailedLogin(rateKey);
    res.status(400).json({ error: 'Reset code has expired. Please request a new code.' });
    return;
  }

  if (codeRow.attempts >= 5) {
    recordFailedLogin(rateKey);
    db.prepare('DELETE FROM email_verification_codes WHERE id = ?').run(codeRow.id);
    res.status(429).json({ error: 'Too many invalid attempts. Please request a new reset code.' });
    return;
  }

  if (!verifyVerificationCodeHash(normalizedEmail, parsed.data.code, codeRow.code_hash, 'password_reset')) {
    recordFailedLogin(rateKey);
    db.prepare('UPDATE email_verification_codes SET attempts = attempts + 1 WHERE id = ?').run(codeRow.id);
    res.status(400).json({ error: 'Incorrect reset code. Please check and try again.' });
    return;
  }

  const newHash = hashPassword(parsed.data.newPassword);
  const resetTx = db.transaction(() => {
    db.prepare(
      "UPDATE staff_users SET password_hash = ?, email_verified = 1, email_verified_at = COALESCE(email_verified_at, datetime('now')), updated_at = datetime('now') WHERE id = ?"
    ).run(newHash, userRow.id);
    db.prepare('DELETE FROM email_verification_codes WHERE user_id = ?').run(userRow.id);

    writeAuditLog({
      actorId: userRow.id,
      actorEmail: userRow.email,
      actorRole: userRow.role,
      action: 'PASSWORD_RESET',
      tableName: 'staff_users',
      recordId: userRow.id,
      ipAddress: req.ip,
    });
  });

  resetTx();
  clearFailedLogins(rateKey);

  const user: AuthUser = {
    id: userRow.id,
    email: userRow.email,
    fullName: userRow.full_name,
    role: userRow.role,
  };
  const token = signSessionToken(user);
  res.json({ token, user });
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
    res.json({ token, user });
    return;
  }

  const row = db
    .prepare(
      'SELECT id, email, full_name, role, password_hash, is_active, email_verified FROM staff_users WHERE email = ?'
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

  // Strictly block login until email is verified
  if (row.email_verified !== 1) {
    clearFailedLogins(rateKey);
    writeAuditLog({
      actorId: row.id,
      actorEmail: row.email,
      actorRole: row.role,
      action: 'LOGIN_BLOCKED_UNVERIFIED',
      tableName: 'staff_users',
      recordId: row.id,
      ipAddress: req.ip,
    });

    try {
      const verif = await issueEmailVerification({
        userId: row.id,
        email: row.email,
        fullName: row.full_name,
        role: row.role,
      });
      res.status(403).json({
        error: 'Your email address is not verified yet. Enter the verification code sent to your email.',
        code: 'EMAIL_NOT_VERIFIED',
        email: row.email,
        deliveryMode: verif.deliveryMode,
        ...(verif.previewCode ? { previewCode: verif.previewCode } : {}),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Email verification required, but verification email could not be sent.',
        code: 'EMAIL_NOT_VERIFIED',
        email: row.email,
      });
    }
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

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.user) {
    writeAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'LOGOUT',
      tableName: 'staff_users',
      recordId: req.user.id,
      ipAddress: req.ip,
    });
  }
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
  db.prepare(
    'INSERT INTO staff_users (id, email, full_name, role, password_hash, is_active, email_verified) VALUES (?, ?, ?, ?, ?, 1, 0)'
  ).run(id, normalizedEmail, parsed.data.fullName, 'receptionist', hash);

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
      email_verified: 0,
    },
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

// ============================================================================
// Phase 2 & 3 Patients, Search, Queue, Case History & Prescriptions Routes
// ============================================================================
app.use('/api', patientsRouter);
app.use('/api', prescriptionsRouter);
app.use('/api', paymentsRouter);
app.use('/api', reportsAndSettingsRouter);

// ============================================================================
// Chamber Summary Endpoint
// ============================================================================
app.get('/api/chamber/summary', requireAuth, (req: AuthenticatedRequest, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const totalPatients = (
    db.prepare('SELECT COUNT(*) as count FROM patients WHERE deleted_at IS NULL').get() as { count: number }
  ).count;
  const todayQueue = (
    db.prepare('SELECT COUNT(*) as count FROM visits WHERE visit_date = ?').get(today) as { count: number }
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

// ============================================================================
// Vite / Static Serving
// ============================================================================
async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const httpServer = http.createServer(app);
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) {
            next();
            return;
          }
          const patched = result.code.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR disabled: transport.connect skipped */'
          );
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.send(patched);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Masud Homeo Chamber server listening on http://localhost:${port}`);
  });
}

startServer();
