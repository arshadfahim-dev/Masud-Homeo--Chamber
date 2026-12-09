import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../auth.ts';
import { db, writeAuditLog } from '../db.ts';

export const prescriptionsRouter = Router();
prescriptionsRouter.use(requireAuth);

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

function getNextPrescriptionNo(): string {
  const row = db
    .prepare(
      "SELECT prescription_no FROM prescriptions WHERE prescription_no LIKE 'RX-%' ORDER BY CAST(SUBSTR(prescription_no, 4) AS INTEGER) DESC LIMIT 1"
    )
    .get() as { prescription_no: string } | undefined;

  if (!row) return 'RX-0001';
  const num = Number.parseInt(row.prescription_no.slice(3), 10);
  const next = Number.isFinite(num) ? num + 1 : 1;
  return `RX-${String(next).padStart(4, '0')}`;
}

// ============================================================================
// GET /api/remedies?q=... (Remedy autocomplete master list)
// ============================================================================
prescriptionsRouter.get('/remedies', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length === 0) {
    const remedies = db.prepare('SELECT * FROM remedies ORDER BY name ASC LIMIT 50').all();
    res.json({ remedies });
    return;
  }
  const like = `%${q}%`;
  const remedies = db
    .prepare(`
      SELECT * FROM remedies
      WHERE name LIKE ? COLLATE NOCASE OR common_name LIKE ? COLLATE NOCASE
      ORDER BY CASE WHEN name LIKE ? COLLATE NOCASE THEN 0 ELSE 1 END, name ASC
      LIMIT 20
    `)
    .all(like, like, `${q}%`);
  res.json({ remedies });
});

// ============================================================================
// GET /api/prescriptions?q=... (Searchable prescriptions history)
// ============================================================================
prescriptionsRouter.get('/prescriptions', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const like = `%${q}%`;

  const rows = (
    q.length > 0
      ? db
          .prepare(`
            SELECT
              pr.*,
              p.registration_no,
              p.name as patient_name,
              p.age as patient_age,
              p.gender as patient_gender,
              p.mobile as patient_mobile,
              v.visit_date,
              pay.id as payment_id,
              pay.receipt_no,
              pay.total_amount,
              pay.paid_amount,
              pay.due_amount,
              pay.payment_method
            FROM prescriptions pr
            JOIN patients p ON p.id = pr.patient_id
            JOIN visits v ON v.id = pr.visit_id
            LEFT JOIN payments pay ON pay.id = (
              SELECT p2.id FROM payments p2 WHERE p2.visit_id = pr.visit_id ORDER BY p2.created_at DESC LIMIT 1
            )
            WHERE p.deleted_at IS NULL
              AND (
                pr.prescription_no LIKE ? COLLATE NOCASE
                OR p.registration_no LIKE ? COLLATE NOCASE
                OR p.name LIKE ? COLLATE NOCASE
                OR pr.diagnosis LIKE ? COLLATE NOCASE
              )
            ORDER BY pr.created_at DESC
            LIMIT 100
          `)
          .all(like, like, like, like)
      : db
          .prepare(`
            SELECT
              pr.*,
              p.registration_no,
              p.name as patient_name,
              p.age as patient_age,
              p.gender as patient_gender,
              p.mobile as patient_mobile,
              v.visit_date,
              pay.id as payment_id,
              pay.receipt_no,
              pay.total_amount,
              pay.paid_amount,
              pay.due_amount,
              pay.payment_method
            FROM prescriptions pr
            JOIN patients p ON p.id = pr.patient_id
            JOIN visits v ON v.id = pr.visit_id
            LEFT JOIN payments pay ON pay.id = (
              SELECT p2.id FROM payments p2 WHERE p2.visit_id = pr.visit_id ORDER BY p2.created_at DESC LIMIT 1
            )
            WHERE p.deleted_at IS NULL
            ORDER BY pr.created_at DESC
            LIMIT 100
          `)
          .all()
  ) as Array<Record<string, unknown> & { id: string }>;

  const getItems = db.prepare(
    'SELECT * FROM prescription_items WHERE prescription_id = ? ORDER BY sort_order ASC'
  );
  const prescriptions = rows.map((row) => ({
    ...row,
    items: getItems.all(row.id),
  }));

  res.json({ prescriptions });
});

// ============================================================================
// GET /api/visits/:visitId/clinical (Full bundle for Case History + Rx view)
// ============================================================================
prescriptionsRouter.get('/visits/:visitId/clinical', (req, res) => {
  const visit = db
    .prepare('SELECT * FROM visits WHERE id = ?')
    .get(req.params.visitId) as { id: string; patient_id: string } | undefined;

  if (!visit) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }

  const patient = db
    .prepare('SELECT * FROM patients WHERE id = ? AND deleted_at IS NULL')
    .get(visit.patient_id);

  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  const caseHistory =
    db.prepare('SELECT * FROM case_histories WHERE visit_id = ?').get(visit.id) ?? null;

  const rxRow = db
    .prepare('SELECT * FROM prescriptions WHERE visit_id = ?')
    .get(visit.id) as (Record<string, unknown> & { id: string }) | undefined;

  const prescription = rxRow
    ? {
        ...rxRow,
        items: db
          .prepare('SELECT * FROM prescription_items WHERE prescription_id = ? ORDER BY sort_order ASC')
          .all(rxRow.id),
      }
    : null;

  const payment =
    db
      .prepare(`
        SELECT pay.*, p.registration_no, p.name as patient_name, p.mobile as patient_mobile, p.age as patient_age, p.gender as patient_gender
        FROM payments pay
        JOIN patients p ON p.id = pay.patient_id
        WHERE pay.visit_id = ?
        ORDER BY pay.created_at DESC
        LIMIT 1
      `)
      .get(visit.id) ?? null;

  const chamber = db.prepare('SELECT * FROM settings LIMIT 1').get();

  res.json({ visit, patient, caseHistory, prescription, payment, chamber });
});

// ============================================================================
// PUT /api/visits/:visitId/case-history (Doctor only)
// ============================================================================
prescriptionsRouter.put('/visits/:visitId/case-history', requireRole('doctor'), (req: AuthenticatedRequest, res) => {
  const parsed = caseHistorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid case history data.' });
    return;
  }

  const visit = db
    .prepare(`
      SELECT v.id, v.patient_id
      FROM visits v
      JOIN patients p ON p.id = v.patient_id
      WHERE v.id = ? AND p.deleted_at IS NULL
    `)
    .get(req.params.visitId) as { id: string; patient_id: string } | undefined;

  if (!visit) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }

  const d = parsed.data;
  const existing = db
    .prepare('SELECT * FROM case_histories WHERE visit_id = ?')
    .get(visit.id) as { id: string } | undefined;

  const recordId = existing?.id ?? crypto.randomUUID();

  if (existing) {
    db.prepare(`
      UPDATE case_histories
      SET chief_complaints = ?, present_illness = ?, mental_symptoms = ?,
          appetite = ?, thirst = ?, sweat = ?, sleep = ?, thermal_reaction = ?,
          bowel_bladder = ?, past_history = ?, family_history = ?, diagnosis = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      d.chief_complaints,
      d.present_illness,
      d.mental_symptoms,
      d.appetite,
      d.thirst,
      d.sweat,
      d.sleep,
      d.thermal_reaction,
      d.bowel_bladder,
      d.past_history,
      d.family_history,
      d.diagnosis,
      recordId
    );
  } else {
    db.prepare(`
      INSERT INTO case_histories (
        id, visit_id, patient_id, chief_complaints, present_illness, mental_symptoms,
        appetite, thirst, sweat, sleep, thermal_reaction, bowel_bladder,
        past_history, family_history, diagnosis, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      recordId,
      visit.id,
      visit.patient_id,
      d.chief_complaints,
      d.present_illness,
      d.mental_symptoms,
      d.appetite,
      d.thirst,
      d.sweat,
      d.sleep,
      d.thermal_reaction,
      d.bowel_bladder,
      d.past_history,
      d.family_history,
      d.diagnosis,
      req.user?.id ?? null
    );
  }

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: existing ? 'CASE_HISTORY_UPDATED' : 'CASE_HISTORY_CREATED',
    tableName: 'case_histories',
    recordId,
    newData: d,
    ipAddress: req.ip,
  });

  const saved = db.prepare('SELECT * FROM case_histories WHERE id = ?').get(recordId);
  res.json({ caseHistory: saved });
});

// ============================================================================
// POST /api/visits/:visitId/prescription (Doctor only — Upsert prescription + items)
// ============================================================================
prescriptionsRouter.post('/visits/:visitId/prescription', requireRole('doctor'), (req: AuthenticatedRequest, res) => {
  const parsed = savePrescriptionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid prescription data.' });
    return;
  }

  const visit = db
    .prepare(`
      SELECT v.id, v.patient_id
      FROM visits v
      JOIN patients p ON p.id = v.patient_id
      WHERE v.id = ? AND p.deleted_at IS NULL
    `)
    .get(req.params.visitId) as { id: string; patient_id: string } | undefined;

  if (!visit) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }

  const d = parsed.data;
  const followUpDate = d.next_follow_up_date && d.next_follow_up_date.length > 0 ? d.next_follow_up_date : null;

  let prescriptionId = '';

  const saveTx = db.transaction(() => {
    const existing = db
      .prepare('SELECT id, prescription_no FROM prescriptions WHERE visit_id = ?')
      .get(visit.id) as { id: string; prescription_no: string } | undefined;

    if (existing) {
      prescriptionId = existing.id;
      db.prepare(`
        UPDATE prescriptions
        SET diagnosis = ?, advice = ?, next_follow_up_date = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(d.diagnosis, d.advice, followUpDate, prescriptionId);
      db.prepare('DELETE FROM prescription_items WHERE prescription_id = ?').run(prescriptionId);
    } else {
      prescriptionId = crypto.randomUUID();
      const rxNo = getNextPrescriptionNo();
      db.prepare(`
        INSERT INTO prescriptions (
          id, prescription_no, visit_id, patient_id, diagnosis, advice, next_follow_up_date, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        prescriptionId,
        rxNo,
        visit.id,
        visit.patient_id,
        d.diagnosis,
        d.advice,
        followUpDate,
        req.user?.id ?? null
      );
    }

    const findRemedy = db.prepare('SELECT id FROM remedies WHERE name = ? COLLATE NOCASE');
    const insertItem = db.prepare(`
      INSERT INTO prescription_items (
        id, prescription_id, remedy_id, remedy_name, potency, dose, instructions, duration, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    d.items.forEach((item, index) => {
      const rem = findRemedy.get(item.remedy_name) as { id: string } | undefined;
      insertItem.run(
        crypto.randomUUID(),
        prescriptionId,
        rem?.id ?? null,
        item.remedy_name,
        item.potency,
        item.dose,
        item.instructions,
        item.duration,
        index + 1
      );
    });

    if (d.markDone) {
      db.prepare("UPDATE visits SET queue_status = 'done', updated_at = datetime('now') WHERE id = ?").run(
        visit.id
      );
    }

    writeAuditLog({
      actorId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      action: existing ? 'PRESCRIPTION_UPDATED' : 'PRESCRIPTION_CREATED',
      tableName: 'prescriptions',
      recordId: prescriptionId,
      newData: { diagnosis: d.diagnosis, itemsCount: d.items.length, next_follow_up_date: followUpDate },
      ipAddress: req.ip,
    });
  });

  saveTx();

  const rx = db.prepare('SELECT * FROM prescriptions WHERE id = ?').get(prescriptionId) as Record<string, unknown>;
  const items = db
    .prepare('SELECT * FROM prescription_items WHERE prescription_id = ? ORDER BY sort_order ASC')
    .all(prescriptionId);

  res.status(201).json({ prescription: { ...rx, items } });
});

// ============================================================================
// GET /api/prescriptions/:id (Full print bundle)
// ============================================================================
prescriptionsRouter.get('/prescriptions/:id', (req, res) => {
  const rx = db
    .prepare('SELECT * FROM prescriptions WHERE id = ?')
    .get(req.params.id) as (Record<string, unknown> & { id: string; visit_id: string; patient_id: string }) | undefined;

  if (!rx) {
    res.status(404).json({ error: 'Prescription not found.' });
    return;
  }

  const patient = db
    .prepare('SELECT * FROM patients WHERE id = ? AND deleted_at IS NULL')
    .get(rx.patient_id);
  if (!patient) {
    res.status(404).json({ error: 'Prescription not found.' });
    return;
  }

  const visit = db.prepare('SELECT * FROM visits WHERE id = ?').get(rx.visit_id);
  const caseHistory = db.prepare('SELECT * FROM case_histories WHERE visit_id = ?').get(rx.visit_id) ?? null;
  const items = db
    .prepare('SELECT * FROM prescription_items WHERE prescription_id = ? ORDER BY sort_order ASC')
    .all(rx.id);
  const chamber = db.prepare('SELECT * FROM settings LIMIT 1').get();

  res.json({ prescription: { ...rx, items }, patient, visit, caseHistory, chamber });
});
