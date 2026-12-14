import { Router } from 'express';
import { z } from 'zod';
import {
  requireSupabaseAuth,
  writeSupabaseAuditLog,
  type SupabaseAuthenticatedRequest,
} from '../authSupabase.ts';
import {
  fetchAllPaginated,
  getClientIp,
  getClinicTodayDate,
  getSupabaseAdmin,
  isUuid,
  roundMoney,
  sanitizeSearchTerm,
} from '../supabase.ts';

export const supabasePaymentsRouter = Router();
supabasePaymentsRouter.use(requireSupabaseAuth);

const createPaymentSchema = z.object({
  patientId: z.string().trim().uuid('Patient is required'),
  visitId: z.string().trim().uuid('Invalid visit ID').nullable().optional(),
  visit_fee: z.number().finite().min(0).max(100000),
  medicine_charge: z.number().finite().min(0).max(100000),
  discount: z.number().finite().min(0).max(100000),
  paid_amount: z.number().finite().min(0).max(200000),
  payment_method: z.enum(['cash', 'bkash', 'nagad']),
  notes: z.string().trim().max(500).optional().default(''),
});

const collectDueSchema = z.object({
  amountPaid: z.number().finite().positive('Amount must be greater than zero').max(200000),
  payment_method: z.enum(['cash', 'bkash', 'nagad']),
  notes: z.string().trim().max(500).optional().default(''),
  applyToAllPatientDues: z.boolean().optional().default(false),
});

const visitPaymentSchema = z.object({
  visit_fee: z.number().finite().min(0).max(100000),
  medicine_charge: z.number().finite().min(0).max(100000),
  discount: z.number().finite().min(0).max(100000),
  paid_amount: z.number().finite().min(0).max(200000),
  payment_method: z.enum(['cash', 'bkash', 'nagad']),
  notes: z.string().trim().max(500).optional().default(''),
});

function formatPaymentRow(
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
// GET /api/payments?q=...
// ============================================================================
supabasePaymentsRouter.get('/payments', async (req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const safeQ = sanitizeSearchTerm(rawQ);
    const today = getClinicTodayDate();

    let listQuery = supabase
      .from('payments')
      .select(
        `
        *,
        patients!inner (registration_no, name, mobile, age, gender, deleted_at)
      `
      )
      .is('patients.deleted_at', null);

    if (safeQ.length > 0) {
      const { data: matchedPatients, error: patErr } = await supabase
        .from('patients')
        .select('id')
        .is('deleted_at', null)
        .or(`registration_no.ilike.%${safeQ}%,name.ilike.%${safeQ}%,mobile.ilike.%${safeQ}%`)
        .limit(200);

      if (patErr) throw new Error(patErr.message);

      const matchedIds = ((matchedPatients ?? []) as Array<{ id: string }>).map((p) => p.id);
      if (matchedIds.length > 0) {
        listQuery = listQuery.or(
          `receipt_no.ilike.%${safeQ}%,patient_id.in.(${matchedIds.join(',')})`
        );
      } else {
        listQuery = listQuery.ilike('receipt_no', `%${safeQ}%`);
      }
    }

    const [recentPaymentsRes, allActivePayments, chamberRes] = await Promise.all([
      listQuery.order('created_at', { ascending: false }).limit(150),

      fetchAllPaginated<Record<string, unknown>>((from, to) =>
        supabase
          .from('payments')
          .select(
            `
            id, patient_id, paid_amount, due_amount, created_at,
            patients!inner (id, registration_no, name, mobile, deleted_at)
          `
          )
          .is('patients.deleted_at', null)
          .order('created_at', { ascending: false })
          .range(from, to)
      ),

      supabase.from('settings').select('*').limit(1).maybeSingle(),
    ]);

    if (recentPaymentsRes.error) throw new Error(recentPaymentsRes.error.message);
    if (chamberRes.error) throw new Error(chamberRes.error.message);

    const payments = ((recentPaymentsRes.data ?? []) as Array<Record<string, unknown>>).map((row) => {
      const p = (Array.isArray(row.patients) ? row.patients[0] : row.patients) as Record<string, unknown>;
      const { patients: _p, ...rest } = row;
      return formatPaymentRow(rest, p);
    });

    let todayIncome = 0;
    let totalCollected = 0;
    let totalOutstandingDue = 0;

    const duesMap = new Map<
      string,
      {
        patient_id: string;
        registration_no: string;
        patient_name: string;
        patient_mobile: string;
        total_due: number;
        last_payment_at: string;
        latest_due_payment_id: string;
      }
    >();

    for (const pay of allActivePayments) {
      const paid = Number(pay.paid_amount ?? 0);
      const due = Number(pay.due_amount ?? 0);
      const createdAt = String(pay.created_at ?? '');
      totalCollected = roundMoney(totalCollected + paid);
      totalOutstandingDue = roundMoney(totalOutstandingDue + due);

      if (createdAt && getClinicTodayDate(new Date(createdAt)) === today) {
        todayIncome = roundMoney(todayIncome + paid);
      }

      if (due > 0) {
        const p = (Array.isArray(pay.patients) ? pay.patients[0] : pay.patients) as Record<string, unknown>;
        const patientId = String(pay.patient_id);
        const existing = duesMap.get(patientId);
        if (!existing) {
          duesMap.set(patientId, {
            patient_id: patientId,
            registration_no: String(p?.registration_no ?? ''),
            patient_name: String(p?.name ?? ''),
            patient_mobile: String(p?.mobile ?? ''),
            total_due: roundMoney(due),
            last_payment_at: createdAt,
            latest_due_payment_id: String(pay.id),
          });
        } else {
          existing.total_due = roundMoney(existing.total_due + due);
          if (createdAt > existing.last_payment_at) {
            existing.last_payment_at = createdAt;
            existing.latest_due_payment_id = String(pay.id);
          }
        }
      }
    }

    const duesList = Array.from(duesMap.values()).sort((a, b) => b.total_due - a.total_due);
    const chamber = chamberRes.data
      ? {
          ...chamberRes.data,
          default_visit_fee: Number(chamberRes.data.default_visit_fee ?? 500),
          default_follow_up_fee: Number(chamberRes.data.default_follow_up_fee ?? 300),
          default_medicine_charge: Number(chamberRes.data.default_medicine_charge ?? 200),
        }
      : {
          chamber_name: 'Masud Homeo Chamber',
          chamber_name_bn: 'মাসুদ হোমিও চেম্বার',
          doctor_name: 'Dr. Mazharul Islam Masud',
          doctor_name_bn: 'ডা. মাজহারুল ইসলাম মাসুদ',
          qualifications: 'DHMS (Dhaka), BHMS',
          default_visit_fee: 500,
          default_follow_up_fee: 300,
          default_medicine_charge: 200,
        };

    res.json({
      payments,
      duesList,
      summary: {
        todayIncome,
        totalCollected,
        totalOutstandingDue,
        duesCount: duesList.length,
      },
      defaults: {
        visitFee: Number(chamber.default_visit_fee ?? 500),
        followUpFee: Number(chamber.default_follow_up_fee ?? 300),
        medicineCharge: Number(chamber.default_medicine_charge ?? 200),
      },
      chamber,
    });
  } catch (err) {
    console.error('List payments error:', err);
    res.status(500).json({ error: 'Could not load payments.' });
  }
});

// ============================================================================
// POST /api/payments
// ============================================================================
supabasePaymentsRouter.post('/payments', async (req: SupabaseAuthenticatedRequest, res) => {
  const parsed = createPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment payload.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const d = parsed.data;

    const { data: patient, error: patErr } = await supabase
      .from('patients')
      .select('id, registration_no, name, mobile, age, gender')
      .eq('id', d.patientId)
      .is('deleted_at', null)
      .maybeSingle();

    if (patErr) throw new Error(patErr.message);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    if (d.visitId) {
      const { data: visit, error: visitErr } = await supabase
        .from('visits')
        .select('id')
        .eq('id', d.visitId)
        .eq('patient_id', patient.id)
        .maybeSingle();

      if (visitErr) throw new Error(visitErr.message);
      if (!visit) {
        res.status(400).json({ error: 'Selected visit does not belong to this patient.' });
        return;
      }
    }

    const totalAmount = roundMoney(Math.max(0, d.visit_fee + d.medicine_charge - d.discount));
    const clampedPaid = roundMoney(Math.min(d.paid_amount, totalAmount));
    const dueAmount = roundMoney(Math.max(0, totalAmount - clampedPaid));

    const { data: inserted, error: insErr } = await supabase
      .from('payments')
      .insert({
        visit_id: d.visitId ?? null,
        patient_id: patient.id,
        visit_fee: d.visit_fee,
        medicine_charge: d.medicine_charge,
        discount: d.discount,
        total_amount: totalAmount,
        paid_amount: clampedPaid,
        due_amount: dueAmount,
        payment_method: d.payment_method,
        notes: d.notes,
        received_by: req.user?.id || null,
      })
      .select('*')
      .single();

    if (insErr) throw new Error(insErr.message);

    await writeSupabaseAuditLog({
      actor: req.user,
      action: 'PAYMENT_RECORDED',
      tableName: 'payments',
      recordId: inserted.id,
      newData: {
        receipt_no: inserted.receipt_no,
        patient_id: patient.id,
        total_amount: totalAmount,
        paid_amount: clampedPaid,
        due_amount: dueAmount,
        method: d.payment_method,
      },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ payment: formatPaymentRow(inserted, patient) });
  } catch (err) {
    console.error('Create payment error:', err);
    res.status(500).json({ error: 'Could not record payment.' });
  }
});

// ============================================================================
// POST /api/payments/:id/collect-due (Atomic FIFO / single due collection RPC)
// ============================================================================
supabasePaymentsRouter.post('/payments/:id/collect-due', async (req: SupabaseAuthenticatedRequest, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json({ error: 'Payment record not found.' });
    return;
  }

  const parsed = collectDueSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid due collection payload.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc('rpc_collect_payment_due', {
      p_payment_id: req.params.id,
      p_amount_paid: parsed.data.amountPaid,
      p_payment_method: parsed.data.payment_method,
      p_notes: parsed.data.notes,
      p_apply_to_all: parsed.data.applyToAllPatientDues,
      p_actor_id: req.user?.id || null,
      p_actor_email: req.user?.email || '',
      p_actor_role: req.user?.role || '',
      p_ip_address: getClientIp(req),
    });

    if (error) {
      if (error.message.includes('PAYMENT_NOT_FOUND')) {
        res.status(404).json({ error: 'Payment record not found.' });
        return;
      }
      if (error.message.includes('NO_REMAINING_DUE')) {
        res.status(400).json({ error: 'This receipt has no remaining due.' });
        return;
      }
      throw new Error(error.message);
    }

    res.json({ payment: formatPaymentRow((data ?? {}) as Record<string, unknown>) });
  } catch (err) {
    console.error('Collect due error:', err);
    res.status(500).json({ error: 'Could not collect due payment.' });
  }
});

// ============================================================================
// GET /api/payments/:id (Single printable receipt bundle)
// ============================================================================
supabasePaymentsRouter.get('/payments/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    res.status(404).json({ error: 'Receipt not found.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const [payRes, chamberRes] = await Promise.all([
      supabase
        .from('payments')
        .select(
          `
          *,
          patients!inner (registration_no, name, mobile, age, gender, deleted_at)
        `
        )
        .eq('id', req.params.id)
        .is('patients.deleted_at', null)
        .maybeSingle(),

      supabase.from('settings').select('*').limit(1).maybeSingle(),
    ]);

    if (payRes.error) throw new Error(payRes.error.message);
    if (chamberRes.error) throw new Error(chamberRes.error.message);

    if (!payRes.data) {
      res.status(404).json({ error: 'Receipt not found.' });
      return;
    }

    const row = payRes.data as Record<string, unknown>;
    const patient = (Array.isArray(row.patients) ? row.patients[0] : row.patients) as Record<string, unknown>;
    const { patients: _p, ...rest } = row;

    res.json({
      payment: formatPaymentRow(rest, patient),
      chamber: chamberRes.data ?? null,
    });
  } catch (err) {
    console.error('Get payment receipt error:', err);
    res.status(500).json({ error: 'Could not load receipt.' });
  }
});

// ============================================================================
// PUT /api/visits/:visitId/payment (Atomic visit-linked payment upsert RPC)
// ============================================================================
supabasePaymentsRouter.put('/visits/:visitId/payment', async (req: SupabaseAuthenticatedRequest, res) => {
  if (!isUuid(req.params.visitId)) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }

  const parsed = visitPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment payload.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const d = parsed.data;
    const { data, error } = await supabase.rpc('rpc_upsert_visit_payment', {
      p_visit_id: req.params.visitId,
      p_visit_fee: d.visit_fee,
      p_medicine_charge: d.medicine_charge,
      p_discount: d.discount,
      p_paid_amount: d.paid_amount,
      p_payment_method: d.payment_method,
      p_notes: d.notes,
      p_actor_id: req.user?.id || null,
      p_actor_email: req.user?.email || '',
      p_actor_role: req.user?.role || '',
      p_ip_address: getClientIp(req),
    });

    if (error) {
      if (error.message.includes('VISIT_OR_PATIENT_NOT_FOUND')) {
        res.status(404).json({ error: 'Visit or patient not found.' });
        return;
      }
      throw new Error(error.message);
    }

    res.json({ payment: formatPaymentRow((data ?? {}) as Record<string, unknown>) });
  } catch (err) {
    console.error('Visit payment upsert error:', err);
    res.status(500).json({ error: 'Could not save visit payment.' });
  }
});
