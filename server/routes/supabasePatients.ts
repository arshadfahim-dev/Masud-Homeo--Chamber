import { Router } from 'express';
import { z } from 'zod';
import {
  requireSupabaseAuth,
  requireSupabaseRole,
  writeSupabaseAuditLog,
  type SupabaseAuthenticatedRequest,
} from '../authSupabase.ts';
import {
  getClientIp,
  getClinicDayUtcBounds,
  getClinicTodayDate,
  getSupabaseAdmin,
  isUuid,
  roundMoney,
  sanitizeSearchTerm,
  shiftDateDays,
} from '../supabase.ts';

export const supabasePatientsRouter = Router();
supabasePatientsRouter.use(requireSupabaseAuth);

const createPatientSchema = z.object({
  name: z.string().trim().min(2, 'Name is required').max(120),
  age: z.coerce.number().int().min(0).max(130),
  gender: z.enum(['male', 'female', 'other']),
  mobile: z.string().trim().min(6, 'Valid mobile number is required').max(25),
  address: z.string().trim().max(250).optional().default(''),
  occupation: z.string().trim().max(120).optional().default(''),
  chief_complaint: z.string().trim().max(500).optional().default(''),
  addToQueue: z.boolean().optional().default(true),
});

const updatePatientSchema = z.object({
  name: z.string().trim().min(2).max(120),
  age: z.coerce.number().int().min(0).max(130),
  gender: z.enum(['male', 'female', 'other']),
  mobile: z.string().trim().min(6).max(25),
  address: z.string().trim().max(250).optional().default(''),
  occupation: z.string().trim().max(120).optional().default(''),
  chief_complaint: z.string().trim().max(500).optional().default(''),
});

const createVisitSchema = z.object({
  patientId: z.string().trim().uuid('Valid patient ID is required'),
  visitType: z.enum(['new', 'follow_up']).optional().default('follow_up'),
  notes: z.string().trim().max(500).optional().default(''),
});

const updateQueueStatusSchema = z.object({
  queueStatus: z.enum(['waiting', 'in_progress', 'done']),
});

function extractRegNumber(regNo: string): number {
  if (!regNo || !regNo.startsWith('HC-')) return 0;
  const num = Number.parseInt(regNo.slice(3), 10);
  return Number.isFinite(num) ? num : 0;
}

// ============================================================================
// GET /api/dashboard
// ============================================================================
supabasePatientsRouter.get('/dashboard', async (_req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const today = getClinicTodayDate();
    const sevenDaysAgo = shiftDateDays(today, -7);
    const { startIso, endExclusiveIso } = getClinicDayUtcBounds(today);

    const [queueRes, incomeRes, remindersRes, chamberRes] = await Promise.all([
      supabase
        .from('visits')
        .select(
          `
          id, patient_id, visit_date, visit_type, queue_status, token_number, notes, created_at,
          patients!inner (registration_no, name, age, gender, mobile, chief_complaint, deleted_at)
        `
        )
        .eq('visit_date', today)
        .is('patients.deleted_at', null)
        .order('token_number', { ascending: true })
        .order('created_at', { ascending: true }),

      supabase
        .from('payments')
        .select('paid_amount, patients!inner(deleted_at)')
        .gte('created_at', startIso)
        .lt('created_at', endExclusiveIso)
        .is('patients.deleted_at', null),

      supabase
        .from('prescriptions')
        .select(
          `
          id, prescription_no, diagnosis, next_follow_up_date,
          patients!inner (id, registration_no, name, mobile, deleted_at)
        `
        )
        .not('next_follow_up_date', 'is', null)
        .lte('next_follow_up_date', today)
        .gte('next_follow_up_date', sevenDaysAgo)
        .is('patients.deleted_at', null)
        .order('next_follow_up_date', { ascending: false })
        .limit(15),

      supabase
        .from('settings')
        .select(
          'chamber_name, chamber_name_bn, doctor_name, doctor_name_bn, qualifications, chamber_address, chamber_phone'
        )
        .limit(1)
        .maybeSingle(),
    ]);

    if (queueRes.error) throw new Error(queueRes.error.message);
    if (incomeRes.error) throw new Error(incomeRes.error.message);
    if (remindersRes.error) throw new Error(remindersRes.error.message);

    const rawQueue = (queueRes.data ?? []) as Array<Record<string, unknown>>;
    const queuedPatientIdsToday = new Set<string>();
    let newToday = 0;
    let followUpToday = 0;

    const queue = rawQueue.map((row) => {
      const p = (Array.isArray(row.patients) ? row.patients[0] : row.patients) as Record<string, unknown>;
      const patientId = String(row.patient_id);
      queuedPatientIdsToday.add(patientId);
      if (row.visit_type === 'new') newToday += 1;
      if (row.visit_type === 'follow_up') followUpToday += 1;

      return {
        visit_id: row.id,
        patient_id: patientId,
        visit_date: row.visit_date,
        visit_type: row.visit_type,
        queue_status: row.queue_status,
        token_number: Number(row.token_number ?? 1),
        notes: row.notes || '',
        registration_no: p?.registration_no || '',
        name: p?.name || '',
        age: Number(p?.age ?? 0),
        gender: p?.gender || 'other',
        mobile: p?.mobile || '',
        chief_complaint: p?.chief_complaint || '',
      };
    });

    const todayIncome = roundMoney(
      ((incomeRes.data ?? []) as Array<{ paid_amount: number | string }>).reduce(
        (sum, pay) => sum + Number(pay.paid_amount ?? 0),
        0
      )
    );

    const followUpReminders = ((remindersRes.data ?? []) as Array<Record<string, unknown>>).map((rx) => {
      const p = (Array.isArray(rx.patients) ? rx.patients[0] : rx.patients) as Record<string, unknown>;
      const patientId = String(p?.id ?? '');
      return {
        prescription_id: rx.id,
        prescription_no: rx.prescription_no,
        diagnosis: rx.diagnosis || '',
        next_follow_up_date: rx.next_follow_up_date,
        patient_id: patientId,
        registration_no: p?.registration_no || '',
        name: p?.name || '',
        mobile: p?.mobile || '',
        already_queued_today: queuedPatientIdsToday.has(patientId) ? 1 : 0,
      };
    });

    res.json({
      today,
      stats: {
        totalToday: queue.length,
        newToday,
        followUpToday,
        todayIncome,
      },
      queue,
      followUpReminders,
      chamber: chamberRes.data ?? {
        chamber_name: 'Masud Homeo Chamber',
        chamber_name_bn: 'মাসুদ হোমিও চেম্বার',
        doctor_name: 'Dr. Mazharul Islam Masud',
        doctor_name_bn: 'ডা. মাজহারুল ইসলাম মাসুদ',
        qualifications: 'DHMS (Dhaka), BHMS',
        chamber_address: 'Dhaka, Bangladesh',
        chamber_phone: '',
      },
    });
  } catch (err) {
    console.error('Dashboard load error:', err);
    res.status(500).json({ error: 'Could not load dashboard data.' });
  }
});

// ============================================================================
// GET /api/patients?q=...&limit=...
// ============================================================================
supabasePatientsRouter.get('/patients', async (req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const safeQuery = sanitizeSearchTerm(rawQuery);
    const limitParam = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
    const limit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 50;

    let queryBuilder = supabase
      .from('patients')
      .select('*')
      .is('deleted_at', null);

    if (safeQuery.length > 0) {
      queryBuilder = queryBuilder.or(
        `registration_no.ilike.%${safeQuery}%,name.ilike.%${safeQuery}%,mobile.ilike.%${safeQuery}%`
      );
    }

    const { data: patientRows, error } = await queryBuilder
      .order('created_at', { ascending: false })
      .limit(safeQuery.length > 0 ? Math.max(limit, 100) : Math.max(limit, 200));

    if (error) throw new Error(error.message);

    const rows = (patientRows ?? []) as Array<Record<string, unknown> & { id: string; registration_no: string }>;

    if (safeQuery.length > 0) {
      const qLower = safeQuery.toLowerCase();
      rows.sort((a, b) => {
        const aPrefix = a.registration_no.toLowerCase().startsWith(qLower) ? 0 : 1;
        const bPrefix = b.registration_no.toLowerCase().startsWith(qLower) ? 0 : 1;
        if (aPrefix !== bPrefix) return aPrefix - bPrefix;
        return extractRegNumber(b.registration_no) - extractRegNumber(a.registration_no);
      });
    } else {
      rows.sort((a, b) => extractRegNumber(b.registration_no) - extractRegNumber(a.registration_no));
    }

    const sliced = rows.slice(0, limit);
    const patientIds = sliced.map((p) => p.id);

    if (patientIds.length === 0) {
      res.json({ patients: [] });
      return;
    }

    const [visitsRes, paymentsRes] = await Promise.all([
      supabase.from('visits').select('patient_id, visit_date').in('patient_id', patientIds),
      supabase.from('payments').select('patient_id, due_amount').in('patient_id', patientIds),
    ]);

    if (visitsRes.error) throw new Error(visitsRes.error.message);
    if (paymentsRes.error) throw new Error(paymentsRes.error.message);

    const visitAgg = new Map<string, { count: number; lastDate: string | null }>();
    for (const v of (visitsRes.data ?? []) as Array<{ patient_id: string; visit_date: string }>) {
      const cur = visitAgg.get(v.patient_id) ?? { count: 0, lastDate: null };
      cur.count += 1;
      if (!cur.lastDate || v.visit_date > cur.lastDate) {
        cur.lastDate = v.visit_date;
      }
      visitAgg.set(v.patient_id, cur);
    }

    const dueAgg = new Map<string, number>();
    for (const pay of (paymentsRes.data ?? []) as Array<{ patient_id: string; due_amount: number | string }>) {
      const prev = dueAgg.get(pay.patient_id) ?? 0;
      dueAgg.set(pay.patient_id, roundMoney(prev + Number(pay.due_amount ?? 0)));
    }

    const patients = sliced.map((p) => {
      const v = visitAgg.get(p.id);
      return {
        ...p,
        visit_count: v?.count ?? 0,
        last_visit_date: v?.lastDate ?? null,
        total_due: dueAgg.get(p.id) ?? 0,
      };
    });

    res.json({ patients });
  } catch (err) {
    console.error('List patients error:', err);
    res.status(500).json({ error: 'Could not load patients.' });
  }
});

// ============================================================================
// POST /api/patients (Atomic HC-XXXX registration + optional today's queue visit)
// ============================================================================
supabasePatientsRouter.post('/patients', async (req: SupabaseAuthenticatedRequest, res) => {
  const parsed = createPatientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid patient details.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const d = parsed.data;

    const { data, error } = await supabase.rpc('rpc_create_patient_with_visit', {
      p_name: d.name,
      p_age: d.age,
      p_gender: d.gender,
      p_mobile: d.mobile,
      p_address: d.address,
      p_occupation: d.occupation,
      p_chief_complaint: d.chief_complaint,
      p_add_to_queue: d.addToQueue,
      p_actor_id: req.user?.id || null,
      p_actor_email: req.user?.email || '',
      p_actor_role: req.user?.role || '',
      p_ip_address: getClientIp(req),
    });

    if (error) {
      console.error('rpc_create_patient_with_visit error:', error.message);
      res.status(500).json({ error: 'Could not register patient.' });
      return;
    }

    const payload = (data ?? {}) as { patient?: unknown; visit?: unknown };
    res.status(201).json({
      patient: payload.patient ?? null,
      visit: payload.visit ?? null,
    });
  } catch (err) {
    console.error('Create patient error:', err);
    res.status(500).json({ error: 'Could not register patient.' });
  }
});

// ============================================================================
// GET /api/patients/:id (Full profile by UUID or HC-XXXX registration_no)
// ============================================================================
supabasePatientsRouter.get('/patients/:id', async (req, res) => {
  const key = req.params.id.trim();
  if (!key || key.length > 80) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();

    const patientQuery = isUuid(key)
      ? supabase.from('patients').select('*').eq('id', key).is('deleted_at', null).maybeSingle()
      : supabase.from('patients').select('*').ilike('registration_no', key).is('deleted_at', null).maybeSingle();

    const { data: patient, error: patErr } = await patientQuery;
    if (patErr) throw new Error(patErr.message);

    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    const [visitsRes, caseRes, rxRes, payRes] = await Promise.all([
      supabase
        .from('visits')
        .select('*')
        .eq('patient_id', patient.id)
        .order('visit_date', { ascending: false })
        .order('token_number', { ascending: false })
        .order('created_at', { ascending: false }),

      supabase.from('case_histories').select('visit_id').eq('patient_id', patient.id),

      supabase
        .from('prescriptions')
        .select('*, prescription_items(*)')
        .eq('patient_id', patient.id)
        .order('created_at', { ascending: false }),

      supabase
        .from('payments')
        .select('*')
        .eq('patient_id', patient.id)
        .order('created_at', { ascending: false }),
    ]);

    if (visitsRes.error) throw new Error(visitsRes.error.message);
    if (caseRes.error) throw new Error(caseRes.error.message);
    if (rxRes.error) throw new Error(rxRes.error.message);
    if (payRes.error) throw new Error(payRes.error.message);

    const caseVisitIds = new Set(((caseRes.data ?? []) as Array<{ visit_id: string }>).map((c) => c.visit_id));
    const rxVisitIds = new Set(((rxRes.data ?? []) as Array<{ visit_id: string }>).map((r) => r.visit_id));

    const visits = ((visitsRes.data ?? []) as Array<Record<string, unknown> & { id: string }>).map((v) => ({
      ...v,
      has_case_history: caseVisitIds.has(v.id) ? 1 : 0,
      has_prescription: rxVisitIds.has(v.id) ? 1 : 0,
    }));

    const prescriptions = ((rxRes.data ?? []) as Array<Record<string, unknown>>).map((rx) => {
      const rawItems = Array.isArray(rx.prescription_items)
        ? (rx.prescription_items as Array<Record<string, unknown>>)
        : [];
      rawItems.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));
      const { prescription_items: _discard, ...rest } = rx;
      return { ...rest, items: rawItems };
    });

    const payments = ((payRes.data ?? []) as Array<Record<string, unknown>>).map((p) => ({
      ...p,
      visit_fee: Number(p.visit_fee ?? 0),
      medicine_charge: Number(p.medicine_charge ?? 0),
      discount: Number(p.discount ?? 0),
      total_amount: Number(p.total_amount ?? 0),
      paid_amount: Number(p.paid_amount ?? 0),
      due_amount: Number(p.due_amount ?? 0),
    }));

    const totalPaid = roundMoney(payments.reduce((sum, p) => sum + p.paid_amount, 0));
    const totalDue = roundMoney(payments.reduce((sum, p) => sum + p.due_amount, 0));

    res.json({
      patient,
      visits,
      prescriptions,
      payments,
      summary: {
        totalVisits: visits.length,
        totalPaid,
        totalDue,
      },
    });
  } catch (err) {
    console.error('Patient profile error:', err);
    res.status(500).json({ error: 'Could not load patient profile.' });
  }
});

// ============================================================================
// PATCH /api/patients/:id
// ============================================================================
supabasePatientsRouter.patch('/patients/:id', async (req: SupabaseAuthenticatedRequest, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  const parsed = updatePatientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid patient details.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: existing, error: fetchErr } = await supabase
      .from('patients')
      .select('*')
      .eq('id', req.params.id)
      .is('deleted_at', null)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (!existing) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    const d = parsed.data;
    const { data: updated, error: updateErr } = await supabase
      .from('patients')
      .update({
        name: d.name,
        age: d.age,
        gender: d.gender,
        mobile: d.mobile,
        address: d.address,
        occupation: d.occupation,
        chief_complaint: d.chief_complaint,
      })
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (updateErr) throw new Error(updateErr.message);

    await writeSupabaseAuditLog({
      actor: req.user,
      action: 'PATIENT_UPDATED',
      tableName: 'patients',
      recordId: req.params.id,
      oldData: existing,
      newData: d,
      ipAddress: getClientIp(req),
    });

    res.json({ patient: updated });
  } catch (err) {
    console.error('Update patient error:', err);
    res.status(500).json({ error: 'Could not update patient info.' });
  }
});

// ============================================================================
// DELETE /api/patients/:id (Soft Delete ONLY — Doctor only)
// ============================================================================
supabasePatientsRouter.delete(
  '/patients/:id',
  requireSupabaseRole('doctor'),
  async (req: SupabaseAuthenticatedRequest, res) => {
    if (!isUuid(req.params.id)) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: existing, error: fetchErr } = await supabase
        .from('patients')
        .select('id, registration_no, name')
        .eq('id', req.params.id)
        .is('deleted_at', null)
        .maybeSingle();

      if (fetchErr) throw new Error(fetchErr.message);
      if (!existing) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }

      const { error: delErr } = await supabase
        .from('patients')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', req.params.id);

      if (delErr) throw new Error(delErr.message);

      await writeSupabaseAuditLog({
        actor: req.user,
        action: 'PATIENT_SOFT_DELETED',
        tableName: 'patients',
        recordId: req.params.id,
        oldData: existing,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      console.error('Soft delete patient error:', err);
      res.status(500).json({ error: 'Could not archive patient.' });
    }
  }
);

// ============================================================================
// POST /api/visits (Add today's visit / follow-up visit to queue)
// ============================================================================
supabasePatientsRouter.post('/visits', async (req: SupabaseAuthenticatedRequest, res) => {
  const parsed = createVisitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid patient ID is required.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: patient, error: patErr } = await supabase
      .from('patients')
      .select('id, registration_no, name')
      .eq('id', parsed.data.patientId)
      .is('deleted_at', null)
      .maybeSingle();

    if (patErr) throw new Error(patErr.message);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    const today = getClinicTodayDate();
    const { data: maxRow, error: maxErr } = await supabase
      .from('visits')
      .select('token_number')
      .eq('visit_date', today)
      .order('token_number', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (maxErr) throw new Error(maxErr.message);
    const nextToken = Number(maxRow?.token_number ?? 0) + 1;

    const { data: visit, error: insErr } = await supabase
      .from('visits')
      .insert({
        patient_id: patient.id,
        visit_date: today,
        visit_type: parsed.data.visitType,
        queue_status: 'waiting',
        token_number: nextToken,
        notes: parsed.data.notes,
        created_by: req.user?.id || null,
      })
      .select('*')
      .single();

    if (insErr) throw new Error(insErr.message);

    await writeSupabaseAuditLog({
      actor: req.user,
      action: 'VISIT_CREATED',
      tableName: 'visits',
      recordId: visit.id,
      newData: {
        patient_id: patient.id,
        registration_no: patient.registration_no,
        visit_type: parsed.data.visitType,
        token_number: nextToken,
      },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ visit });
  } catch (err) {
    console.error('Create visit error:', err);
    res.status(500).json({ error: 'Could not add visit.' });
  }
});

// ============================================================================
// PATCH /api/visits/:id/status (Queue status transitions: waiting | in_progress | done)
// ============================================================================
supabasePatientsRouter.patch('/visits/:id/status', async (req: SupabaseAuthenticatedRequest, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }

  const parsed = updateQueueStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid queue status.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: existing, error: fetchErr } = await supabase
      .from('visits')
      .select('id, queue_status, patient_id, patients!inner(deleted_at)')
      .eq('id', req.params.id)
      .is('patients.deleted_at', null)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (!existing) {
      res.status(404).json({ error: 'Visit not found.' });
      return;
    }

    const { data: visit, error: updErr } = await supabase
      .from('visits')
      .update({ queue_status: parsed.data.queueStatus })
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (updErr) throw new Error(updErr.message);

    await writeSupabaseAuditLog({
      actor: req.user,
      action: 'QUEUE_STATUS_UPDATED',
      tableName: 'visits',
      recordId: req.params.id,
      oldData: { queue_status: existing.queue_status },
      newData: { queue_status: parsed.data.queueStatus },
      ipAddress: getClientIp(req),
    });

    res.json({ visit });
  } catch (err) {
    console.error('Update queue status error:', err);
    res.status(500).json({ error: 'Could not update queue status.' });
  }
});
