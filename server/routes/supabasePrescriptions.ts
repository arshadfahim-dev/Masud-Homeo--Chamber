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
  getSupabaseAdmin,
  isUuid,
  roundMoney,
  sanitizeSearchTerm,
} from '../supabase.ts';

export const supabasePrescriptionsRouter = Router();
supabasePrescriptionsRouter.use(requireSupabaseAuth);

const caseHistorySchema = z.object({
  chief_complaints: z.string().trim().max(2000).default(''),
  present_illness: z.string().trim().max(2000).default(''),
  mental_symptoms: z.string().trim().max(2000).default(''),
  appetite: z.string().trim().max(500).default(''),
  thirst: z.string().trim().max(500).default(''),
  sweat: z.string().trim().max(500).default(''),
  sleep: z.string().trim().max(500).default(''),
  thermal_reaction: z.string().trim().max(300).default(''),
  bowel_bladder: z.string().trim().max(500).default(''),
  past_history: z.string().trim().max(2000).default(''),
  family_history: z.string().trim().max(2000).default(''),
  diagnosis: z.string().trim().max(500).default(''),
});

const prescriptionItemSchema = z.object({
  remedy_name: z.string().trim().min(1, 'Remedy name is required').max(150),
  potency: z.string().trim().min(1, 'Potency is required').max(40),
  dose: z.string().trim().max(150).default(''),
  instructions: z.string().trim().max(300).default(''),
  duration: z.string().trim().max(100).default(''),
});

const savePrescriptionSchema = z.object({
  diagnosis: z.string().trim().max(500).default(''),
  advice: z.string().trim().max(2000).default(''),
  next_follow_up_date: z
    .string()
    .trim()
    .refine((val) => val === '' || /^\d{4}-\d{2}-\d{2}$/.test(val), {
      message: 'Follow-up date must be YYYY-MM-DD',
    })
    .nullable()
    .optional(),
  markDone: z.boolean().optional().default(true),
  items: z.array(prescriptionItemSchema).min(1, 'Add at least one medicine'),
});

function formatRemedyRow(row: Record<string, unknown>) {
  const potencies = row.available_potencies;
  return {
    ...row,
    available_potencies: Array.isArray(potencies)
      ? potencies.join(', ')
      : String(potencies ?? ''),
  };
}

function normalizePaymentRow(
  pay: Record<string, unknown>,
  patient?: Record<string, unknown> | null
) {
  return {
    ...pay,
    visit_fee: Number(pay.visit_fee ?? 0),
    medicine_charge: Number(pay.medicine_charge ?? 0),
    discount: Number(pay.discount ?? 0),
    total_amount: Number(pay.total_amount ?? 0),
    paid_amount: Number(pay.paid_amount ?? 0),
    due_amount: Number(pay.due_amount ?? 0),
    ...(patient
      ? {
          registration_no: patient.registration_no,
          patient_name: patient.name,
          patient_mobile: patient.mobile,
          patient_age: Number(patient.age ?? 0),
          patient_gender: patient.gender,
        }
      : {}),
  };
}

// ============================================================================
// GET /api/remedies?q=... (Remedy autocomplete master list)
// ============================================================================
supabasePrescriptionsRouter.get('/remedies', async (req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const safeQ = sanitizeSearchTerm(rawQ);

    if (safeQ.length === 0) {
      const { data, error } = await supabase
        .from('remedies')
        .select('*')
        .order('name', { ascending: true })
        .limit(50);

      if (error) throw new Error(error.message);
      res.json({
        remedies: ((data ?? []) as Array<Record<string, unknown>>).map(formatRemedyRow),
      });
      return;
    }

    const { data, error } = await supabase
      .from('remedies')
      .select('*')
      .or(`name.ilike.%${safeQ}%,common_name.ilike.%${safeQ}%`)
      .order('name', { ascending: true })
      .limit(40);

    if (error) throw new Error(error.message);

    const qLower = safeQ.toLowerCase();
    const sorted = ((data ?? []) as Array<Record<string, unknown>>).sort((a, b) => {
      const aPrefix = String(a.name ?? '').toLowerCase().startsWith(qLower) ? 0 : 1;
      const bPrefix = String(b.name ?? '').toLowerCase().startsWith(qLower) ? 0 : 1;
      if (aPrefix !== bPrefix) return aPrefix - bPrefix;
      return String(a.name ?? '').localeCompare(String(b.name ?? ''));
    });

    res.json({ remedies: sorted.slice(0, 20).map(formatRemedyRow) });
  } catch (err) {
    console.error('List remedies error:', err);
    res.status(500).json({ error: 'Could not load remedies.' });
  }
});

// ============================================================================
// GET /api/prescriptions?q=... (Searchable prescriptions history)
// ============================================================================
supabasePrescriptionsRouter.get('/prescriptions', async (req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const safeQ = sanitizeSearchTerm(rawQ);

    let rxQuery = supabase
      .from('prescriptions')
      .select(
        `
        *,
        patients!inner (registration_no, name, age, gender, mobile, deleted_at),
        visits!inner (visit_date)
      `
      )
      .is('patients.deleted_at', null);

    if (safeQ.length > 0) {
      const { data: matchedPatients, error: patSearchErr } = await supabase
        .from('patients')
        .select('id')
        .is('deleted_at', null)
        .or(`registration_no.ilike.%${safeQ}%,name.ilike.%${safeQ}%`)
        .limit(200);

      if (patSearchErr) throw new Error(patSearchErr.message);

      const matchedIds = ((matchedPatients ?? []) as Array<{ id: string }>).map((p) => p.id);
      if (matchedIds.length > 0) {
        rxQuery = rxQuery.or(
          `prescription_no.ilike.%${safeQ}%,diagnosis.ilike.%${safeQ}%,patient_id.in.(${matchedIds.join(',')})`
        );
      } else {
        rxQuery = rxQuery.or(`prescription_no.ilike.%${safeQ}%,diagnosis.ilike.%${safeQ}%`);
      }
    }

    const { data: rows, error } = await rxQuery
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw new Error(error.message);

    const rxRows = (rows ?? []) as Array<Record<string, unknown> & { id: string; visit_id: string }>;
    if (rxRows.length === 0) {
      res.json({ prescriptions: [] });
      return;
    }

    const rxIds = rxRows.map((r) => r.id);
    const visitIds = Array.from(new Set(rxRows.map((r) => r.visit_id)));

    const [itemsRes, paymentsRes] = await Promise.all([
      supabase
        .from('prescription_items')
        .select('*')
        .in('prescription_id', rxIds)
        .order('sort_order', { ascending: true }),

      supabase
        .from('payments')
        .select('id, visit_id, receipt_no, total_amount, paid_amount, due_amount, payment_method, created_at')
        .in('visit_id', visitIds)
        .order('created_at', { ascending: false }),
    ]);

    if (itemsRes.error) throw new Error(itemsRes.error.message);
    if (paymentsRes.error) throw new Error(paymentsRes.error.message);

    const itemsByRx = new Map<string, Array<Record<string, unknown>>>();
    for (const item of (itemsRes.data ?? []) as Array<Record<string, unknown> & { prescription_id: string }>) {
      const list = itemsByRx.get(item.prescription_id) ?? [];
      list.push(item);
      itemsByRx.set(item.prescription_id, list);
    }

    const latestPaymentByVisit = new Map<string, Record<string, unknown>>();
    for (const pay of (paymentsRes.data ?? []) as Array<Record<string, unknown> & { visit_id: string | null }>) {
      if (pay.visit_id && !latestPaymentByVisit.has(pay.visit_id)) {
        latestPaymentByVisit.set(pay.visit_id, pay);
      }
    }

    const prescriptions = rxRows.map((row) => {
      const p = (Array.isArray(row.patients) ? row.patients[0] : row.patients) as Record<string, unknown>;
      const v = (Array.isArray(row.visits) ? row.visits[0] : row.visits) as Record<string, unknown>;
      const pay = latestPaymentByVisit.get(row.visit_id);
      const { patients: _p, visits: _v, ...rxData } = row;

      return {
        ...rxData,
        registration_no: p?.registration_no || '',
        patient_name: p?.name || '',
        patient_age: Number(p?.age ?? 0),
        patient_gender: p?.gender || 'other',
        patient_mobile: p?.mobile || '',
        visit_date: v?.visit_date || '',
        payment_id: pay?.id ?? null,
        receipt_no: pay?.receipt_no ?? null,
        total_amount: pay ? roundMoney(Number(pay.total_amount ?? 0)) : null,
        paid_amount: pay ? roundMoney(Number(pay.paid_amount ?? 0)) : null,
        due_amount: pay ? roundMoney(Number(pay.due_amount ?? 0)) : null,
        payment_method: pay?.payment_method ?? null,
        items: itemsByRx.get(row.id) ?? [],
      };
    });

    res.json({ prescriptions });
  } catch (err) {
    console.error('List prescriptions error:', err);
    res.status(500).json({ error: 'Could not load prescriptions.' });
  }
});

// ============================================================================
// GET /api/visits/:visitId/clinical (Full bundle for Case History + Rx view)
// ============================================================================
supabasePrescriptionsRouter.get('/visits/:visitId/clinical', async (req, res) => {
  if (!isUuid(req.params.visitId)) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: visit, error: visitErr } = await supabase
      .from('visits')
      .select('*')
      .eq('id', req.params.visitId)
      .maybeSingle();

    if (visitErr) throw new Error(visitErr.message);
    if (!visit) {
      res.status(404).json({ error: 'Visit not found.' });
      return;
    }

    const { data: patient, error: patErr } = await supabase
      .from('patients')
      .select('*')
      .eq('id', visit.patient_id)
      .is('deleted_at', null)
      .maybeSingle();

    if (patErr) throw new Error(patErr.message);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    const [caseRes, rxRes, payRes, chamberRes] = await Promise.all([
      supabase.from('case_histories').select('*').eq('visit_id', visit.id).maybeSingle(),
      supabase.from('prescriptions').select('*').eq('visit_id', visit.id).maybeSingle(),
      supabase
        .from('payments')
        .select('*')
        .eq('visit_id', visit.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from('settings').select('*').limit(1).maybeSingle(),
    ]);

    if (caseRes.error) throw new Error(caseRes.error.message);
    if (rxRes.error) throw new Error(rxRes.error.message);
    if (payRes.error) throw new Error(payRes.error.message);
    if (chamberRes.error) throw new Error(chamberRes.error.message);

    let prescription: Record<string, unknown> | null = null;
    if (rxRes.data) {
      const { data: items, error: itemsErr } = await supabase
        .from('prescription_items')
        .select('*')
        .eq('prescription_id', rxRes.data.id)
        .order('sort_order', { ascending: true });

      if (itemsErr) throw new Error(itemsErr.message);
      prescription = { ...rxRes.data, items: items ?? [] };
    }

    const payment = payRes.data ? normalizePaymentRow(payRes.data, patient) : null;
    const chamber = chamberRes.data
      ? {
          ...chamberRes.data,
          default_visit_fee: Number(chamberRes.data.default_visit_fee ?? 500),
          default_follow_up_fee: Number(chamberRes.data.default_follow_up_fee ?? 300),
          default_medicine_charge: Number(chamberRes.data.default_medicine_charge ?? 200),
        }
      : null;

    res.json({
      visit,
      patient,
      caseHistory: caseRes.data ?? null,
      prescription,
      payment,
      chamber,
    });
  } catch (err) {
    console.error('Clinical bundle error:', err);
    res.status(500).json({ error: 'Could not load consultation details.' });
  }
});

// ============================================================================
// PUT /api/visits/:visitId/case-history (Doctor only)
// ============================================================================
supabasePrescriptionsRouter.put(
  '/visits/:visitId/case-history',
  requireSupabaseRole('doctor'),
  async (req: SupabaseAuthenticatedRequest, res) => {
    if (!isUuid(req.params.visitId)) {
      res.status(404).json({ error: 'Visit not found.' });
      return;
    }

    const parsed = caseHistorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid case history data.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const { data: visit, error: visitErr } = await supabase
        .from('visits')
        .select('id, patient_id, patients!inner(deleted_at)')
        .eq('id', req.params.visitId)
        .is('patients.deleted_at', null)
        .maybeSingle();

      if (visitErr) throw new Error(visitErr.message);
      if (!visit) {
        res.status(404).json({ error: 'Visit not found.' });
        return;
      }

      const { data: existing, error: existErr } = await supabase
        .from('case_histories')
        .select('id')
        .eq('visit_id', visit.id)
        .maybeSingle();

      if (existErr) throw new Error(existErr.message);

      const d = parsed.data;
      const { data: saved, error: saveErr } = await supabase
        .from('case_histories')
        .upsert(
          {
            visit_id: visit.id,
            patient_id: visit.patient_id,
            ...d,
            ...(existing ? {} : { created_by: req.user?.id || null }),
          },
          { onConflict: 'visit_id' }
        )
        .select('*')
        .single();

      if (saveErr) throw new Error(saveErr.message);

      await writeSupabaseAuditLog({
        actor: req.user,
        action: existing ? 'CASE_HISTORY_UPDATED' : 'CASE_HISTORY_CREATED',
        tableName: 'case_histories',
        recordId: saved.id,
        newData: d,
        ipAddress: getClientIp(req),
      });

      res.json({ caseHistory: saved });
    } catch (err) {
      console.error('Save case history error:', err);
      res.status(500).json({ error: 'Could not save case history.' });
    }
  }
);

// ============================================================================
// POST /api/visits/:visitId/prescription (Doctor only — Atomic RPC upsert)
// ============================================================================
supabasePrescriptionsRouter.post(
  '/visits/:visitId/prescription',
  requireSupabaseRole('doctor'),
  async (req: SupabaseAuthenticatedRequest, res) => {
    if (!isUuid(req.params.visitId)) {
      res.status(404).json({ error: 'Visit not found.' });
      return;
    }

    const parsed = savePrescriptionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid prescription data.' });
      return;
    }

    try {
      const supabase = getSupabaseAdmin();
      const d = parsed.data;
      const followUpDate =
        d.next_follow_up_date && d.next_follow_up_date.length > 0 ? d.next_follow_up_date : null;

      const { data, error } = await supabase.rpc('rpc_upsert_prescription_with_items', {
        p_visit_id: req.params.visitId,
        p_diagnosis: d.diagnosis,
        p_advice: d.advice,
        p_next_follow_up_date: followUpDate,
        p_mark_done: d.markDone,
        p_items: d.items,
        p_actor_id: req.user?.id || null,
        p_actor_email: req.user?.email || '',
        p_actor_role: req.user?.role || '',
        p_ip_address: getClientIp(req),
      });

      if (error) {
        if (error.message.includes('VISIT_NOT_FOUND')) {
          res.status(404).json({ error: 'Visit not found.' });
          return;
        }
        throw new Error(error.message);
      }

      res.status(201).json({ prescription: data });
    } catch (err) {
      console.error('Save prescription error:', err);
      res.status(500).json({ error: 'Could not save prescription.' });
    }
  }
);

// ============================================================================
// GET /api/prescriptions/:id (Full print bundle)
// ============================================================================
supabasePrescriptionsRouter.get('/prescriptions/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json({ error: 'Prescription not found.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: rx, error: rxErr } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();

    if (rxErr) throw new Error(rxErr.message);
    if (!rx) {
      res.status(404).json({ error: 'Prescription not found.' });
      return;
    }

    const { data: patient, error: patErr } = await supabase
      .from('patients')
      .select('*')
      .eq('id', rx.patient_id)
      .is('deleted_at', null)
      .maybeSingle();

    if (patErr) throw new Error(patErr.message);
    if (!patient) {
      res.status(404).json({ error: 'Prescription not found.' });
      return;
    }

    const [visitRes, caseRes, itemsRes, chamberRes] = await Promise.all([
      supabase.from('visits').select('*').eq('id', rx.visit_id).maybeSingle(),
      supabase.from('case_histories').select('*').eq('visit_id', rx.visit_id).maybeSingle(),
      supabase
        .from('prescription_items')
        .select('*')
        .eq('prescription_id', rx.id)
        .order('sort_order', { ascending: true }),
      supabase.from('settings').select('*').limit(1).maybeSingle(),
    ]);

    if (visitRes.error) throw new Error(visitRes.error.message);
    if (caseRes.error) throw new Error(caseRes.error.message);
    if (itemsRes.error) throw new Error(itemsRes.error.message);
    if (chamberRes.error) throw new Error(chamberRes.error.message);

    res.json({
      prescription: { ...rx, items: itemsRes.data ?? [] },
      patient,
      visit: visitRes.data ?? null,
      caseHistory: caseRes.data ?? null,
      chamber: chamberRes.data ?? null,
    });
  } catch (err) {
    console.error('Get prescription error:', err);
    res.status(500).json({ error: 'Could not load prescription.' });
  }
});
