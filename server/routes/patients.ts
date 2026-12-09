import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../auth.ts';
import { db, getClinicTodayDate, writeAuditLog } from '../db.ts';

export const patientsRouter = Router();
patientsRouter.use(requireAuth);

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
  patientId: z.string().trim().min(1),
  visitType: z.enum(['new', 'follow_up']).optional().default('follow_up'),
  notes: z.string().trim().max(500).optional().default(''),
});

const updateQueueStatusSchema = z.object({
  queueStatus: z.enum(['waiting', 'in_progress', 'done']),
});

function getNextRegistrationNo(): string {
  const row = db
    .prepare("SELECT registration_no FROM patients WHERE registration_no LIKE 'HC-%' ORDER BY CAST(SUBSTR(registration_no, 4) AS INTEGER) DESC LIMIT 1")
    .get() as { registration_no: string } | undefined;

  if (!row) return 'HC-0001';
  const num = Number.parseInt(row.registration_no.slice(3), 10);
  const next = Number.isFinite(num) ? num + 1 : 1;
  return `HC-${String(next).padStart(4, '0')}`;
}

function getNextTokenForDate(visitDate: string): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(token_number), 0) as max_token FROM visits WHERE visit_date = ?')
    .get(visitDate) as { max_token: number };
  return (row?.max_token ?? 0) + 1;
}

// ============================================================================
// GET /api/dashboard
// ============================================================================
patientsRouter.get('/dashboard', (_req, res) => {
  const today = getClinicTodayDate();

  const statsRow = db
    .prepare(`
      SELECT
        COUNT(*) as total_today,
        SUM(CASE WHEN v.visit_type = 'new' THEN 1 ELSE 0 END) as new_today,
        SUM(CASE WHEN v.visit_type = 'follow_up' THEN 1 ELSE 0 END) as follow_up_today
      FROM visits v
      JOIN patients p ON p.id = v.patient_id
      WHERE v.visit_date = ? AND p.deleted_at IS NULL
    `)
    .get(today) as { total_today: number; new_today: number | null; follow_up_today: number | null };

  const incomeRow = db
    .prepare(`
      SELECT COALESCE(SUM(pay.paid_amount), 0) as today_income
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE date(pay.created_at, '+6 hours') = ? AND p.deleted_at IS NULL
    `)
    .get(today) as { today_income: number };

  const queue = db
    .prepare(`
      SELECT
        v.id as visit_id,
        v.patient_id,
        v.visit_date,
        v.visit_type,
        v.queue_status,
        v.token_number,
        v.notes,
        p.registration_no,
        p.name,
        p.age,
        p.gender,
        p.mobile,
        p.chief_complaint
      FROM visits v
      JOIN patients p ON p.id = v.patient_id
      WHERE v.visit_date = ? AND p.deleted_at IS NULL
      ORDER BY v.token_number ASC, v.created_at ASC
    `)
    .all(today);

  const followUpReminders = db
    .prepare(`
      SELECT
        pr.id as prescription_id,
        pr.prescription_no,
        pr.diagnosis,
        pr.next_follow_up_date,
        p.id as patient_id,
        p.registration_no,
        p.name,
        p.mobile,
        EXISTS (
          SELECT 1 FROM visits v2 WHERE v2.patient_id = p.id AND v2.visit_date = ?
        ) as already_queued_today
      FROM prescriptions pr
      JOIN patients p ON p.id = pr.patient_id
      WHERE pr.next_follow_up_date IS NOT NULL
        AND pr.next_follow_up_date <= ?
        AND pr.next_follow_up_date >= date(?, '-7 days')
        AND p.deleted_at IS NULL
      ORDER BY pr.next_follow_up_date DESC
      LIMIT 15
    `)
    .all(today, today, today);

  const chamber = db
    .prepare(
      'SELECT chamber_name, chamber_name_bn, doctor_name, doctor_name_bn, qualifications, chamber_address, chamber_phone FROM settings LIMIT 1'
    )
    .get();

  res.json({
    today,
    stats: {
      totalToday: statsRow?.total_today ?? 0,
      newToday: statsRow?.new_today ?? 0,
      followUpToday: statsRow?.follow_up_today ?? 0,
      todayIncome: incomeRow?.today_income ?? 0,
    },
    queue,
    followUpReminders,
    chamber,
  });
});

// ============================================================================
// GET /api/patients?q=...
// ============================================================================
patientsRouter.get('/patients', (req, res) => {
  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limitParam = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
  const limit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 50;

  if (rawQuery.length > 0) {
    const like = `%${rawQuery}%`;
    const patients = db
      .prepare(`
        SELECT
          p.*,
          (SELECT COUNT(*) FROM visits v WHERE v.patient_id = p.id) as visit_count,
          (SELECT MAX(visit_date) FROM visits v WHERE v.patient_id = p.id) as last_visit_date,
          (SELECT COALESCE(SUM(due_amount), 0) FROM payments pay WHERE pay.patient_id = p.id) as total_due
        FROM patients p
        WHERE p.deleted_at IS NULL
          AND (
            p.registration_no LIKE ? COLLATE NOCASE
            OR p.name LIKE ? COLLATE NOCASE
            OR p.mobile LIKE ?
          )
        ORDER BY
          CASE WHEN p.registration_no LIKE ? COLLATE NOCASE THEN 0 ELSE 1 END,
          p.registration_no DESC
        LIMIT ?
      `)
      .all(like, like, like, `${rawQuery}%`, limit);

    res.json({ patients });
    return;
  }

  const patients = db
    .prepare(`
      SELECT
        p.*,
        (SELECT COUNT(*) FROM visits v WHERE v.patient_id = p.id) as visit_count,
        (SELECT MAX(visit_date) FROM visits v WHERE v.patient_id = p.id) as last_visit_date,
        (SELECT COALESCE(SUM(due_amount), 0) FROM payments pay WHERE pay.patient_id = p.id) as total_due
      FROM patients p
      WHERE p.deleted_at IS NULL
      ORDER BY CAST(SUBSTR(p.registration_no, 4) AS INTEGER) DESC, p.created_at DESC
      LIMIT ?
    `)
    .all(limit);

  res.json({ patients });
});

// ============================================================================
// POST /api/patients (auto-generates HC-XXXX and adds to today's queue)
// ============================================================================
patientsRouter.post('/patients', (req: AuthenticatedRequest, res) => {
  const parsed = createPatientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid patient details.' });
    return;
  }

  const data = parsed.data;
  const today = getClinicTodayDate();
  const patientId = crypto.randomUUID();
  let createdRegNo = '';
  let createdVisit: Record<string, unknown> | null = null;

  const createTx = db.transaction(() => {
    createdRegNo = getNextRegistrationNo();

    db.prepare(`
      INSERT INTO patients (
        id, registration_no, name, age, gender, mobile, address, occupation, chief_complaint, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      patientId,
      createdRegNo,
      data.name,
      data.age,
      data.gender,
      data.mobile,
      data.address,
      data.occupation,
      data.chief_complaint,
      req.user?.id ?? null
    );

    writeAuditLog({
      actorId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      action: 'PATIENT_CREATED',
      tableName: 'patients',
      recordId: patientId,
      newData: { registration_no: createdRegNo, name: data.name, mobile: data.mobile },
      ipAddress: req.ip,
    });

    if (data.addToQueue) {
      const visitId = crypto.randomUUID();
      const tokenNumber = getNextTokenForDate(today);

      db.prepare(`
        INSERT INTO visits (
          id, patient_id, visit_date, visit_type, queue_status, token_number, notes, created_by
        ) VALUES (?, ?, ?, 'new', 'waiting', ?, ?, ?)
      `).run(visitId, patientId, today, tokenNumber, data.chief_complaint, req.user?.id ?? null);

      writeAuditLog({
        actorId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        action: 'VISIT_CREATED',
        tableName: 'visits',
        recordId: visitId,
        newData: { patient_id: patientId, visit_type: 'new', token_number: tokenNumber },
        ipAddress: req.ip,
      });

      createdVisit = db.prepare('SELECT * FROM visits WHERE id = ?').get(visitId) as Record<string, unknown>;
    }
  });

  createTx();
  const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(patientId);
  res.status(201).json({ patient, visit: createdVisit });
});

// ============================================================================
// GET /api/patients/:id (Full profile by UUID or HC-XXXX registration_no)
// ============================================================================
patientsRouter.get('/patients/:id', (req, res) => {
  const key = req.params.id.trim();
  const patient = db
    .prepare(
      'SELECT * FROM patients WHERE (id = ? OR registration_no = ? COLLATE NOCASE) AND deleted_at IS NULL LIMIT 1'
    )
    .get(key, key) as { id: string } | undefined;

  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  const visits = db
    .prepare(`
      SELECT
        v.*,
        EXISTS (SELECT 1 FROM case_histories ch WHERE ch.visit_id = v.id) as has_case_history,
        EXISTS (SELECT 1 FROM prescriptions pr WHERE pr.visit_id = v.id) as has_prescription
      FROM visits v
      WHERE v.patient_id = ?
      ORDER BY v.visit_date DESC, v.token_number DESC, v.created_at DESC
    `)
    .all(patient.id);

  const prescriptionsRaw = db
    .prepare('SELECT * FROM prescriptions WHERE patient_id = ? ORDER BY created_at DESC')
    .all(patient.id) as Array<{ id: string }>;

  const getItems = db.prepare(
    'SELECT * FROM prescription_items WHERE prescription_id = ? ORDER BY sort_order ASC'
  );
  const prescriptions = prescriptionsRaw.map((rx) => ({
    ...rx,
    items: getItems.all(rx.id),
  }));

  const payments = db
    .prepare('SELECT * FROM payments WHERE patient_id = ? ORDER BY created_at DESC')
    .all(patient.id) as Array<{ paid_amount: number; due_amount: number }>;

  const totalPaid = payments.reduce((sum, p) => sum + Number(p.paid_amount || 0), 0);
  const totalDue = payments.reduce((sum, p) => sum + Number(p.due_amount || 0), 0);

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
});

// ============================================================================
// PATCH /api/patients/:id
// ============================================================================
patientsRouter.patch('/patients/:id', (req: AuthenticatedRequest, res) => {
  const parsed = updatePatientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid patient details.' });
    return;
  }

  const existing = db
    .prepare('SELECT * FROM patients WHERE id = ? AND deleted_at IS NULL')
    .get(req.params.id) as Record<string, unknown> | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  const d = parsed.data;
  db.prepare(`
    UPDATE patients
    SET name = ?, age = ?, gender = ?, mobile = ?, address = ?, occupation = ?, chief_complaint = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(d.name, d.age, d.gender, d.mobile, d.address, d.occupation, d.chief_complaint, req.params.id);

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'PATIENT_UPDATED',
    tableName: 'patients',
    recordId: req.params.id,
    oldData: existing,
    newData: d,
    ipAddress: req.ip,
  });

  const updated = db.prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
  res.json({ patient: updated });
});

// ============================================================================
// DELETE /api/patients/:id (Soft Delete ONLY — Doctor only)
// ============================================================================
patientsRouter.delete('/patients/:id', requireRole('doctor'), (req: AuthenticatedRequest, res) => {
  const existing = db
    .prepare('SELECT id, registration_no, name FROM patients WHERE id = ? AND deleted_at IS NULL')
    .get(req.params.id) as { id: string; registration_no: string; name: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  db.prepare("UPDATE patients SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(
    req.params.id
  );

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'PATIENT_SOFT_DELETED',
    tableName: 'patients',
    recordId: req.params.id,
    oldData: existing,
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

// ============================================================================
// POST /api/visits (Add today's visit / follow-up visit to queue)
// ============================================================================
patientsRouter.post('/visits', (req: AuthenticatedRequest, res) => {
  const parsed = createVisitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid patient ID is required.' });
    return;
  }

  const patient = db
    .prepare('SELECT id, registration_no, name FROM patients WHERE id = ? AND deleted_at IS NULL')
    .get(parsed.data.patientId) as { id: string; registration_no: string; name: string } | undefined;

  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  const today = getClinicTodayDate();
  const visitId = crypto.randomUUID();
  const tokenNumber = getNextTokenForDate(today);

  db.prepare(`
    INSERT INTO visits (
      id, patient_id, visit_date, visit_type, queue_status, token_number, notes, created_by
    ) VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?)
  `).run(
    visitId,
    patient.id,
    today,
    parsed.data.visitType,
    tokenNumber,
    parsed.data.notes,
    req.user?.id ?? null
  );

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'VISIT_CREATED',
    tableName: 'visits',
    recordId: visitId,
    newData: {
      patient_id: patient.id,
      registration_no: patient.registration_no,
      visit_type: parsed.data.visitType,
      token_number: tokenNumber,
    },
    ipAddress: req.ip,
  });

  const visit = db.prepare('SELECT * FROM visits WHERE id = ?').get(visitId);
  res.status(201).json({ visit });
});

// ============================================================================
// PATCH /api/visits/:id/status (Queue status transitions: waiting | in_progress | done)
// ============================================================================
patientsRouter.patch('/visits/:id/status', (req: AuthenticatedRequest, res) => {
  const parsed = updateQueueStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid queue status.' });
    return;
  }

  const existing = db
    .prepare(`
      SELECT v.id, v.queue_status, v.patient_id
      FROM visits v
      JOIN patients p ON p.id = v.patient_id
      WHERE v.id = ? AND p.deleted_at IS NULL
    `)
    .get(req.params.id) as { id: string; queue_status: string; patient_id: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }

  db.prepare("UPDATE visits SET queue_status = ?, updated_at = datetime('now') WHERE id = ?").run(
    parsed.data.queueStatus,
    req.params.id
  );

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'QUEUE_STATUS_UPDATED',
    tableName: 'visits',
    recordId: req.params.id,
    oldData: { queue_status: existing.queue_status },
    newData: { queue_status: parsed.data.queueStatus },
    ipAddress: req.ip,
  });

  const visit = db.prepare('SELECT * FROM visits WHERE id = ?').get(req.params.id);
  res.json({ visit });
});
