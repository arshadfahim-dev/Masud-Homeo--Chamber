import type { NextFunction, Request, Response } from 'express';
import { getClientIp, getSupabaseAdmin, isSupabaseConfigured } from './supabase.ts';

export type StaffRole = 'doctor' | 'receptionist';

export interface SupabaseAuthUser {
  id: string;
  email: string;
  fullName: string;
  role: StaffRole;
}

export interface SupabaseAuthenticatedRequest extends Request {
  user?: SupabaseAuthUser;
}

interface StaffProfileRow {
  id: string;
  email: string;
  full_name: string;
  role: StaffRole;
  is_active: boolean;
}

interface StaffInviteRow {
  slot: string;
  email: string;
  full_name: string;
  is_active: boolean;
}

const DEFAULT_DOCTOR_EMAIL = 'mdarshadfahim5@gmail.com';

export function getBootstrapDoctorEmail(): string {
  return (process.env.DOCTOR_EMAIL?.trim() || DEFAULT_DOCTOR_EMAIL).toLowerCase();
}

function sanitizeDisplayName(rawName: unknown, email: string): string {
  const fallback = email.split('@')[0] || 'Clinic Staff';
  const candidate = typeof rawName === 'string' ? rawName.trim() : '';
  const chosen = candidate.length >= 2 ? candidate : fallback;
  return chosen.slice(0, 100);
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

export async function writeSupabaseAuditLog(params: {
  actor?: SupabaseAuthUser | null;
  action: string;
  tableName: string;
  recordId: string;
  oldData?: unknown;
  newData?: unknown;
  ipAddress?: string;
}): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('audit_logs').insert({
      actor_id: params.actor?.id || null,
      actor_email: params.actor?.email || '',
      actor_role: params.actor?.role || '',
      action: params.action,
      table_name: params.tableName,
      record_id: params.recordId,
      old_data: params.oldData ?? null,
      new_data: params.newData ?? null,
      ip_address: (params.ipAddress || '').slice(0, 64),
    });
    if (error) {
      console.error('Supabase audit_logs insert failed:', error.message);
    }
  } catch (err) {
    console.error('Supabase audit_logs write error:', err);
  }
}

export async function resolveOrProvisionStaffProfile(params: {
  userId: string;
  email: string;
  rawName: unknown;
  ipAddress: string;
}): Promise<
  | { ok: true; user: SupabaseAuthUser }
  | { ok: false; status: number; error: string }
> {
  const supabase = getSupabaseAdmin();
  const normalizedEmail = params.email.trim().toLowerCase();

  // 1. Check existing staff_profiles row for this verified Auth UID
  const { data: existingProfile, error: profileErr } = await supabase
    .from('staff_profiles')
    .select('id, email, full_name, role, is_active')
    .eq('id', params.userId)
    .maybeSingle<StaffProfileRow>();

  if (profileErr) {
    console.error('Failed to load staff_profiles:', profileErr.message);
    return { ok: false, status: 500, error: 'Failed to verify staff permissions.' };
  }

  if (existingProfile) {
    if (!existingProfile.is_active) {
      return {
        ok: false,
        status: 403,
        error: 'Your staff account has been deactivated. Contact the Doctor.',
      };
    }

    if (existingProfile.role === 'receptionist') {
      const { data: invite, error: inviteErr } = await supabase
        .from('staff_invites')
        .select('slot, email, full_name, is_active')
        .eq('slot', 'assistant')
        .maybeSingle<StaffInviteRow>();

      if (inviteErr) {
        console.error('Failed to verify staff_invites:', inviteErr.message);
        return { ok: false, status: 500, error: 'Failed to verify assistant authorization.' };
      }

      if (invite && (!invite.is_active || invite.email.trim().toLowerCase() !== normalizedEmail)) {
        return {
          ok: false,
          status: 403,
          error: 'Assistant access has been revoked or reassigned by the Doctor.',
        };
      }
    }

    return {
      ok: true,
      user: {
        id: existingProfile.id,
        email: existingProfile.email,
        fullName: existingProfile.full_name,
        role: existingProfile.role,
      },
    };
  }

  // 2. First sign-in provisioning: NEVER trust client-supplied role; derive strictly from server rules
  const bootstrapDoctorEmail = getBootstrapDoctorEmail();
  const displayName = sanitizeDisplayName(params.rawName, normalizedEmail);

  if (normalizedEmail === bootstrapDoctorEmail) {
    const { data: insertedDoctor, error: insertErr } = await supabase
      .from('staff_profiles')
      .insert({
        id: params.userId,
        email: normalizedEmail,
        full_name: displayName,
        role: 'doctor',
        is_active: true,
      })
      .select('id, email, full_name, role, is_active')
      .single<StaffProfileRow>();

    if (insertErr) {
      // Handle race condition where parallel first requests try to insert the same user ID
      if (insertErr.code === '23505') {
        const { data: racedProfile } = await supabase
          .from('staff_profiles')
          .select('id, email, full_name, role, is_active')
          .eq('id', params.userId)
          .maybeSingle<StaffProfileRow>();

        if (racedProfile && racedProfile.is_active) {
          return {
            ok: true,
            user: {
              id: racedProfile.id,
              email: racedProfile.email,
              fullName: racedProfile.full_name,
              role: racedProfile.role,
            },
          };
        }

        return {
          ok: false,
          status: 409,
          error: 'A Doctor account is already registered for this chamber.',
        };
      }

      console.error('Failed to provision doctor profile:', insertErr.message);
      return { ok: false, status: 500, error: 'Failed to initialize Doctor profile.' };
    }

    const doctorUser: SupabaseAuthUser = {
      id: insertedDoctor.id,
      email: insertedDoctor.email,
      fullName: insertedDoctor.full_name,
      role: insertedDoctor.role,
    };

    await writeSupabaseAuditLog({
      actor: doctorUser,
      action: 'DOCTOR_PROVISIONED',
      tableName: 'staff_profiles',
      recordId: doctorUser.id,
      newData: { email: doctorUser.email, role: 'doctor' },
      ipAddress: params.ipAddress,
    });

    return { ok: true, user: doctorUser };
  }

  // 3. Otherwise, allow only if explicitly invited in staff_invites (single assistant slot)
  const { data: invite, error: inviteLookupErr } = await supabase
    .from('staff_invites')
    .select('slot, email, full_name, is_active')
    .eq('slot', 'assistant')
    .maybeSingle<StaffInviteRow>();

  if (inviteLookupErr) {
    console.error('Failed to read staff_invites:', inviteLookupErr.message);
    return { ok: false, status: 500, error: 'Failed to verify staff invitation.' };
  }

  const isInvitedAssistant =
    Boolean(invite) &&
    invite!.is_active === true &&
    invite!.email.trim().toLowerCase() === normalizedEmail;

  if (!isInvitedAssistant) {
    return {
      ok: false,
      status: 403,
      error: 'This Google account is not authorized for this chamber. Ask the Doctor to add your Gmail in Settings.',
    };
  }

  const { data: insertedAssistant, error: assistantInsertErr } = await supabase
    .from('staff_profiles')
    .insert({
      id: params.userId,
      email: normalizedEmail,
      full_name: sanitizeDisplayName(invite!.full_name || displayName, normalizedEmail),
      role: 'receptionist',
      is_active: true,
    })
    .select('id, email, full_name, role, is_active')
    .single<StaffProfileRow>();

  if (assistantInsertErr) {
    if (assistantInsertErr.code === '23505') {
      const { data: racedProfile } = await supabase
        .from('staff_profiles')
        .select('id, email, full_name, role, is_active')
        .eq('id', params.userId)
        .maybeSingle<StaffProfileRow>();

      if (racedProfile && racedProfile.is_active) {
        return {
          ok: true,
          user: {
            id: racedProfile.id,
            email: racedProfile.email,
            fullName: racedProfile.full_name,
            role: racedProfile.role,
          },
        };
      }

      return {
        ok: false,
        status: 409,
        error: 'Another Receptionist account is already active. Ask the Doctor to remove the previous assistant first.',
      };
    }

    console.error('Failed to provision receptionist profile:', assistantInsertErr.message);
    return { ok: false, status: 500, error: 'Failed to initialize Receptionist profile.' };
  }

  const assistantUser: SupabaseAuthUser = {
    id: insertedAssistant.id,
    email: insertedAssistant.email,
    fullName: insertedAssistant.full_name,
    role: insertedAssistant.role,
  };

  await writeSupabaseAuditLog({
    actor: assistantUser,
    action: 'RECEPTIONIST_PROVISIONED',
    tableName: 'staff_profiles',
    recordId: assistantUser.id,
    newData: { email: assistantUser.email, role: 'receptionist' },
    ipAddress: params.ipAddress,
  });

  return { ok: true, user: assistantUser };
}

/**
 * Verifies the Supabase Auth JWT from Authorization: Bearer <token>,
 * checks email verification, and resolves authoritative role from public.staff_profiles.
 */
export async function requireSupabaseAuth(
  req: SupabaseAuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!isSupabaseConfigured()) {
    res.status(503).json({ error: 'Database authentication service is not configured.' });
    return;
  }

  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data.user) {
      res.status(401).json({ error: 'Invalid or expired authentication session.' });
      return;
    }

    const authUser = data.user;
    const email = authUser.email?.trim().toLowerCase();
    const isEmailVerified = Boolean(authUser.email_confirmed_at || authUser.confirmed_at);

    if (!email || !isEmailVerified) {
      res.status(403).json({ error: 'A verified email address is required.' });
      return;
    }

    const resolution = await resolveOrProvisionStaffProfile({
      userId: authUser.id,
      email,
      rawName: authUser.user_metadata?.full_name || authUser.user_metadata?.name,
      ipAddress: getClientIp(req),
    });

    if (!resolution.ok) {
      res.status(resolution.status).json({ error: resolution.error });
      return;
    }

    req.user = resolution.user;
    next();
  } catch (err) {
    console.error('Supabase authentication middleware error:', err);
    res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

export function requireSupabaseRole(role: StaffRole) {
  return (req: SupabaseAuthenticatedRequest, res: Response, next: NextFunction): void => {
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
