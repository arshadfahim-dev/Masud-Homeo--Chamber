import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../auth.ts';
import { db, getClinicTodayDate, writeAuditLog } from '../db.ts';

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export const paymentsRouter = Router();
paymentsRouter.use(requireAuth);

const createPaymentSchema = z.object({
  patientId: z.string().trim().min(1, 'Patient is required'),
  visitId: z.string().trim().nullable().optional(),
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

function getNextReceiptNo(): string {
  const row = db
    .prepare(
      "SELECT receipt_no FROM payments WHERE receipt_no LIKE 'MR-%' ORDER BY CAST(SUBSTR(receipt_no, 4) AS INTEGER) DESC LIMIT 1"
    )
    .get() as { receipt_no: string } | undefined;

  if (!row) return 'MR-0001';
  const num = Number.parseInt(row.receipt_no.slice(3), 10);
  const next = Number.isFinite(num) ? num + 1 : 1;
  return `MR-${String(next).padStart(4, '0')}`;
}

// ============================================================================
// GET /api/payments?q=...
// ============================================================================
paymentsRouter.get('/payments', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const like = `%${q}%`;
  const today = getClinicTodayDate();

  const payments = q.length > 0
    ? db
        .prepare(`
          SELECT
            pay.*,
            p.registration_no,
            p.name as patient_name,
            p.mobile as patient_mobile,
            p.age as patient_age,
            p.gender as patient_gender
          FROM payments pay
          JOIN patients p ON p.id = pay.patient_id
          WHERE p.deleted_at IS NULL
            AND (
              pay.receipt_no LIKE ? COLLATE NOCASE
              OR p.registration_no LIKE ? COLLATE NOCASE
              OR p.name LIKE ? COLLATE NOCASE
              OR p.mobile LIKE ?
            )
          ORDER BY pay.created_at DESC
          LIMIT 150
        `)
        .all(like, like, like, like)
    : db
        .prepare(`
          SELECT
            pay.*,
            p.registration_no,
            p.name as patient_name,
            p.mobile as patient_mobile,
            p.age as patient_age,
            p.gender as patient_gender
          FROM payments pay
          JOIN patients p ON p.id = pay.patient_id
          WHERE p.deleted_at IS NULL
          ORDER BY pay.created_at DESC
          LIMIT 150
        `)
        .all();

  const duesList = db
    .prepare(`
      SELECT
        p.id as patient_id,
        p.registration_no,
        p.name as patient_name,
        p.mobile as patient_mobile,
        SUM(pay.due_amount) as total_due,
        MAX(pay.created_at) as last_payment_at,
        (
          SELECT pay2.id FROM payments pay2
          WHERE pay2.patient_id = p.id AND pay2.due_amount > 0
          ORDER BY pay2.created_at DESC LIMIT 1
        ) as latest_due_payment_id
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE p.deleted_at IS NULL AND pay.due_amount > 0
      GROUP BY p.id
      HAVING SUM(pay.due_amount) > 0
      ORDER BY total_due DESC
    `)
    .all();

  const summaryRow = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN date(pay.created_at, '+6 hours') = ? THEN pay.paid_amount ELSE 0 END), 0) as today_income,
        COALESCE(SUM(pay.paid_amount), 0) as total_collected,
        COALESCE(SUM(pay.due_amount), 0) as total_due
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE p.deleted_at IS NULL
    `)
    .get(today) as { today_income: number; total_collected: number; total_due: number };

  const chamber = db.prepare('SELECT * FROM settings LIMIT 1').get() as Record<string, unknown>;

  res.json({
    payments,
    duesList,
    summary: {
      todayIncome: summaryRow?.today_income ?? 0,
      totalCollected: summaryRow?.total_collected ?? 0,
      totalOutstandingDue: summaryRow?.total_due ?? 0,
      duesCount: duesList.length,
    },
    defaults: {
      visitFee: Number(chamber?.default_visit_fee ?? 500),
      followUpFee: Number(chamber?.default_follow_up_fee ?? 300),
      medicineCharge: Number(chamber?.default_medicine_charge ?? 200),
    },
    chamber,
  });
});

// ============================================================================
// POST /api/payments
// ============================================================================
paymentsRouter.post('/payments', (req: AuthenticatedRequest, res) => {
  const parsed = createPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment payload.' });
    return;
  }

  const d = parsed.data;
  const patient = db
    .prepare('SELECT id, registration_no, name FROM patients WHERE id = ? AND deleted_at IS NULL')
    .get(d.patientId) as { id: string; registration_no: string; name: string } | undefined;

  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  if (d.visitId) {
    const visit = db
      .prepare('SELECT id FROM visits WHERE id = ? AND patient_id = ?')
      .get(d.visitId, patient.id);
    if (!visit) {
      res.status(400).json({ error: 'Selected visit does not belong to this patient.' });
      return;
    }
  }

  const totalAmount = roundMoney(Math.max(0, d.visit_fee + d.medicine_charge - d.discount));
  const clampedPaid = roundMoney(Math.min(d.paid_amount, totalAmount));
  const dueAmount = roundMoney(Math.max(0, totalAmount - clampedPaid));

  const paymentId = crypto.randomUUID();
  let receiptNo = '';

  const insertTx = db.transaction(() => {
    receiptNo = getNextReceiptNo();
    db.prepare(`
      INSERT INTO payments (
        id, receipt_no, visit_id, patient_id, visit_fee, medicine_charge, discount,
        total_amount, paid_amount, due_amount, payment_method, notes, received_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      paymentId,
      receiptNo,
      d.visitId ?? null,
      patient.id,
      d.visit_fee,
      d.medicine_charge,
      d.discount,
      totalAmount,
      clampedPaid,
      dueAmount,
      d.payment_method,
      d.notes,
      req.user?.id ?? null
    );

    writeAuditLog({
      actorId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      action: 'PAYMENT_RECORDED',
      tableName: 'payments',
      recordId: paymentId,
      newData: {
        receipt_no: receiptNo,
        patient_id: patient.id,
        total_amount: totalAmount,
        paid_amount: clampedPaid,
        due_amount: dueAmount,
        method: d.payment_method,
      },
      ipAddress: req.ip,
    });
  });

  insertTx();

  const payment = db
    .prepare(`
      SELECT pay.*, p.registration_no, p.name as patient_name, p.mobile as patient_mobile, p.age as patient_age, p.gender as patient_gender
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE pay.id = ?
    `)
    .get(paymentId);

  res.status(201).json({ payment });
});

// ============================================================================
// POST /api/payments/:id/collect-due
// ============================================================================
paymentsRouter.post('/payments/:id/collect-due', (req: AuthenticatedRequest, res) => {
  const parsed = collectDueSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid due collection payload.' });
    return;
  }

  const existing = db
    .prepare(`
      SELECT pay.*
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE pay.id = ? AND p.deleted_at IS NULL
    `)
    .get(req.params.id) as
    | {
        id: string;
        patient_id: string;
        receipt_no: string;
        total_amount: number;
        paid_amount: number;
        due_amount: number;
        notes: string;
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Payment record not found.' });
    return;
  }

  if (existing.due_amount <= 0) {
    res.status(400).json({ error: 'This receipt has no remaining due.' });
    return;
  }

  const noteSuffix = parsed.data.notes
    ? ` | Due collected (${parsed.data.payment_method}): ${parsed.data.notes}`
    : ` | Due collected (${parsed.data.payment_method})`;

  let lastUpdatedId = existing.id;

  const collectTx = db.transaction(() => {
    let remainingToApply = parsed.data.amountPaid;

    const targetRows = parsed.data.applyToAllPatientDues
      ? (db
          .prepare(
            'SELECT id, paid_amount, due_amount, notes FROM payments WHERE patient_id = ? AND due_amount > 0 ORDER BY created_at ASC'
          )
          .all(existing.patient_id) as Array<{
          id: string;
          paid_amount: number;
          due_amount: number;
          notes: string;
        }>)
      : [
          {
            id: existing.id,
            paid_amount: existing.paid_amount,
            due_amount: existing.due_amount,
            notes: existing.notes,
          },
        ];

    const updateStmt = db.prepare(`
      UPDATE payments
      SET paid_amount = ?, due_amount = ?, payment_method = ?, notes = ?, updated_at = datetime('now')
      WHERE id = ?
    `);

    for (const row of targetRows) {
      if (remainingToApply <= 0) break;
      const applied = roundMoney(Math.min(remainingToApply, row.due_amount));
      if (applied <= 0) continue;

      const newPaid = roundMoney(row.paid_amount + applied);
      const newDue = roundMoney(Math.max(0, row.due_amount - applied));
      const updatedNotes = `${row.notes || ''}${noteSuffix}`.replace(/^\s*\|\s*/, '').trim();

      updateStmt.run(newPaid, newDue, parsed.data.payment_method, updatedNotes, row.id);
      lastUpdatedId = row.id;
      remainingToApply = roundMoney(remainingToApply - applied);

      writeAuditLog({
        actorId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        action: 'DUE_COLLECTED',
        tableName: 'payments',
        recordId: row.id,
        oldData: { paid_amount: row.paid_amount, due_amount: row.due_amount },
        newData: {
          paid_amount: newPaid,
          due_amount: newDue,
          collected: applied,
          method: parsed.data.payment_method,
        },
        ipAddress: req.ip,
      });
    }
  });

  collectTx();

  const payment = db
    .prepare(`
      SELECT pay.*, p.registration_no, p.name as patient_name, p.mobile as patient_mobile, p.age as patient_age, p.gender as patient_gender
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE pay.id = ?
    `)
    .get(lastUpdatedId);

  res.json({ payment });
});

// ============================================================================
// GET /api/payments/:id (Single printable receipt bundle)
// ============================================================================
paymentsRouter.get('/payments/:id', (req, res) => {
  const payment = db
    .prepare(`
      SELECT pay.*, p.registration_no, p.name as patient_name, p.mobile as patient_mobile, p.age as patient_age, p.gender as patient_gender
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE pay.id = ? AND p.deleted_at IS NULL
    `)
    .get(req.params.id);

  if (!payment) {
    res.status(404).json({ error: 'Receipt not found.' });
    return;
  }

  const chamber = db.prepare('SELECT * FROM settings LIMIT 1').get();
  res.json({ payment, chamber });
});

// ============================================================================
// PUT /api/visits/:visitId/payment (Create or update payment linked to a visit)
// ============================================================================
const visitPaymentSchema = z.object({
  visit_fee: z.number().finite().min(0).max(100000),
  medicine_charge: z.number().finite().min(0).max(100000),
  discount: z.number().finite().min(0).max(100000),
  paid_amount: z.number().finite().min(0).max(200000),
  payment_method: z.enum(['cash', 'bkash', 'nagad']),
  notes: z.string().trim().max(500).optional().default(''),
});

paymentsRouter.put('/visits/:visitId/payment', (req: AuthenticatedRequest, res) => {
  const parsed = visitPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment payload.' });
    return;
  }

  const visit = db
    .prepare('SELECT id, patient_id FROM visits WHERE id = ?')
    .get(req.params.visitId) as { id: string; patient_id: string } | undefined;

  if (!visit) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }

  const patient = db
    .prepare('SELECT id FROM patients WHERE id = ? AND deleted_at IS NULL')
    .get(visit.patient_id);

  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }

  const d = parsed.data;
  const totalAmount = roundMoney(Math.max(0, d.visit_fee + d.medicine_charge - d.discount));
  const clampedPaid = roundMoney(Math.min(d.paid_amount, totalAmount));
  const dueAmount = roundMoney(Math.max(0, totalAmount - clampedPaid));

  let targetPaymentId = '';

  const upsertTx = db.transaction(() => {
    const existing = db
      .prepare('SELECT id, receipt_no FROM payments WHERE visit_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(visit.id) as { id: string; receipt_no: string } | undefined;

    if (existing) {
      targetPaymentId = existing.id;
      db.prepare(`
        UPDATE payments
        SET visit_fee = ?, medicine_charge = ?, discount = ?, total_amount = ?,
            paid_amount = ?, due_amount = ?, payment_method = ?, notes = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(
        d.visit_fee,
        d.medicine_charge,
        d.discount,
        totalAmount,
        clampedPaid,
        dueAmount,
        d.payment_method,
        d.notes,
        targetPaymentId
      );

      writeAuditLog({
        actorId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        action: 'PAYMENT_UPDATED',
        tableName: 'payments',
        recordId: targetPaymentId,
        newData: {
          receipt_no: existing.receipt_no,
          visit_id: visit.id,
          total_amount: totalAmount,
          paid_amount: clampedPaid,
          due_amount: dueAmount,
          method: d.payment_method,
        },
        ipAddress: req.ip,
      });
    } else {
      targetPaymentId = crypto.randomUUID();
      const receiptNo = getNextReceiptNo();
      db.prepare(`
        INSERT INTO payments (
          id, receipt_no, visit_id, patient_id, visit_fee, medicine_charge, discount,
          total_amount, paid_amount, due_amount, payment_method, notes, received_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        targetPaymentId,
        receiptNo,
        visit.id,
        visit.patient_id,
        d.visit_fee,
        d.medicine_charge,
        d.discount,
        totalAmount,
        clampedPaid,
        dueAmount,
        d.payment_method,
        d.notes,
        req.user?.id ?? null
      );

      writeAuditLog({
        actorId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        action: 'PAYMENT_RECORDED',
        tableName: 'payments',
        recordId: targetPaymentId,
        newData: {
          receipt_no: receiptNo,
          visit_id: visit.id,
          patient_id: visit.patient_id,
          total_amount: totalAmount,
          paid_amount: clampedPaid,
          due_amount: dueAmount,
          method: d.payment_method,
        },
        ipAddress: req.ip,
      });
    }
  });

  upsertTx();

  const payment = db
    .prepare(`
      SELECT pay.*, p.registration_no, p.name as patient_name, p.mobile as patient_mobile, p.age as patient_age, p.gender as patient_gender
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE pay.id = ?
    `)
    .get(targetPaymentId);

  res.json({ payment });
});
