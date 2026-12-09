import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../auth.ts';
import { db, getClinicTodayDate, writeAuditLog } from '../db.ts';

export const reportsAndSettingsRouter = Router();
reportsAndSettingsRouter.use(requireAuth, requireRole('doctor'));

const logoUrlSchema = z
  .string()
  .trim()
  .max(600000, 'Logo image is too large (max ~400KB)')
  .refine(
    (val) => {
      if (val === '') return true;
      if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(val)) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'Logo must be a PNG/JPG/WebP image or valid http(s) URL' }
  );

const updateSettingsSchema = z.object({
  chamber_name: z.string().trim().min(2, 'Chamber name is required').max(150),
  chamber_name_bn: z.string().trim().max(150).default(''),
  doctor_name: z.string().trim().min(2, 'Doctor name is required').max(150),
  doctor_name_bn: z.string().trim().max(150).default(''),
  qualifications: z.string().trim().max(250).default(''),
  registration_body: z.string().trim().max(250).default(''),
  chamber_address: z.string().trim().max(300).default(''),
  chamber_phone: z.string().trim().max(60).default(''),
  logo_url: logoUrlSchema.default(''),
  default_visit_fee: z.number().min(0).max(100000),
  default_follow_up_fee: z.number().min(0).max(100000),
  default_medicine_charge: z.number().min(0).max(100000),
});

type ReportRange = 'daily' | 'monthly' | 'yearly';

function parseRange(raw: unknown): ReportRange {
  if (raw === 'monthly' || raw === 'yearly') return raw;
  return 'daily';
}

function buildReportData(range: ReportRange) {
  let bucketExprVisits = "substr(v.visit_date, 1, 10)";
  let bucketExprPayments = "date(pay.created_at, '+6 hours')";
  let dateFilterVisits = "v.visit_date >= date('now', '+6 hours', '-13 days')";
  let dateFilterPayments = "date(pay.created_at, '+6 hours') >= date('now', '+6 hours', '-13 days')";

  if (range === 'monthly') {
    bucketExprVisits = "substr(v.visit_date, 1, 7)";
    bucketExprPayments = "substr(date(pay.created_at, '+6 hours'), 1, 7)";
    dateFilterVisits = "v.visit_date >= date('now', '+6 hours', '-11 months', 'start of month')";
    dateFilterPayments = "date(pay.created_at, '+6 hours') >= date('now', '+6 hours', '-11 months', 'start of month')";
  } else if (range === 'yearly') {
    bucketExprVisits = "substr(v.visit_date, 1, 4)";
    bucketExprPayments = "substr(date(pay.created_at, '+6 hours'), 1, 4)";
    dateFilterVisits = "v.visit_date >= date('now', '+6 hours', '-4 years', 'start of year')";
    dateFilterPayments = "date(pay.created_at, '+6 hours') >= date('now', '+6 hours', '-4 years', 'start of year')";
  }

  const visitBuckets = db
    .prepare(`
      SELECT ${bucketExprVisits} as bucket, COUNT(*) as patients
      FROM visits v
      JOIN patients p ON p.id = v.patient_id
      WHERE p.deleted_at IS NULL AND ${dateFilterVisits}
      GROUP BY bucket
      ORDER BY bucket ASC
    `)
    .all() as Array<{ bucket: string; patients: number }>;

  const incomeBuckets = db
    .prepare(`
      SELECT ${bucketExprPayments} as bucket, COALESCE(SUM(pay.paid_amount), 0) as income
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE p.deleted_at IS NULL AND ${dateFilterPayments}
      GROUP BY bucket
      ORDER BY bucket ASC
    `)
    .all() as Array<{ bucket: string; income: number }>;

  const mergedMap = new Map<string, { label: string; patients: number; income: number }>();

  // Pre-populate contiguous date labels aligned with clinic timezone
  const todayClinicStr = getClinicTodayDate();
  const [clinicYear, clinicMonth, clinicDay] = todayClinicStr.split('-').map(Number);
  const clinicAnchorUtc = Date.UTC(clinicYear, clinicMonth - 1, clinicDay);

  if (range === 'daily') {
    for (let i = 13; i >= 0; i--) {
      const d = new Date(clinicAnchorUtc - i * 86400000).toISOString().slice(0, 10);
      mergedMap.set(d, { label: d.slice(5), patients: 0, income: 0 });
    }
  } else if (range === 'monthly') {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(clinicYear, clinicMonth - 1 - i, 1));
      const key = d.toISOString().slice(0, 7);
      mergedMap.set(key, { label: key, patients: 0, income: 0 });
    }
  } else {
    for (let i = 4; i >= 0; i--) {
      const key = String(clinicYear - i);
      mergedMap.set(key, { label: key, patients: 0, income: 0 });
    }
  }

  for (const row of visitBuckets) {
    const existing = mergedMap.get(row.bucket);
    if (existing) {
      existing.patients = row.patients;
    } else {
      mergedMap.set(row.bucket, {
        label: range === 'daily' ? row.bucket.slice(5) : row.bucket,
        patients: row.patients,
        income: 0,
      });
    }
  }

  for (const row of incomeBuckets) {
    const existing = mergedMap.get(row.bucket);
    if (existing) {
      existing.income = row.income;
    } else {
      mergedMap.set(row.bucket, {
        label: range === 'daily' ? row.bucket.slice(5) : row.bucket,
        patients: 0,
        income: row.income,
      });
    }
  }

  const series = Array.from(mergedMap.values());
  const rangeVisits = series.reduce((acc, s) => acc + s.patients, 0);
  const rangeIncome = series.reduce((acc, s) => acc + s.income, 0);

  const totalPatients = (
    db.prepare('SELECT COUNT(*) as count FROM patients WHERE deleted_at IS NULL').get() as { count: number }
  ).count;

  const totalOutstandingDue = (
    db
      .prepare(`
        SELECT COALESCE(SUM(pay.due_amount), 0) as total_due
        FROM payments pay
        JOIN patients p ON p.id = pay.patient_id
        WHERE p.deleted_at IS NULL
      `)
      .get() as { total_due: number }
  ).total_due;

  const topRemedies = db
    .prepare(`
      SELECT
        pi.remedy_name,
        COUNT(*) as count,
        COUNT(DISTINCT pr.patient_id) as unique_patients
      FROM prescription_items pi
      JOIN prescriptions pr ON pr.id = pi.prescription_id
      JOIN patients p ON p.id = pr.patient_id
      WHERE p.deleted_at IS NULL
      GROUP BY pi.remedy_name
      ORDER BY count DESC, pi.remedy_name ASC
      LIMIT 10
    `)
    .all() as Array<{ remedy_name: string; count: number; unique_patients: number }>;

  const outstandingDues = db
    .prepare(`
      SELECT
        p.id as patient_id,
        p.registration_no,
        p.name as patient_name,
        p.mobile as patient_mobile,
        SUM(pay.due_amount) as total_due,
        MAX(pay.created_at) as last_payment_at
      FROM payments pay
      JOIN patients p ON p.id = pay.patient_id
      WHERE p.deleted_at IS NULL AND pay.due_amount > 0
      GROUP BY p.id
      HAVING SUM(pay.due_amount) > 0
      ORDER BY total_due DESC
    `)
    .all() as Array<{
    patient_id: string;
    registration_no: string;
    patient_name: string;
    patient_mobile: string;
    total_due: number;
    last_payment_at: string;
  }>;

  return {
    range,
    summary: {
      totalPatients,
      rangeVisits,
      rangeIncome,
      totalOutstandingDue,
    },
    series,
    topRemedies,
    outstandingDues,
  };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

// ============================================================================
// GET /api/reports/overview?range=daily|monthly|yearly
// ============================================================================
reportsAndSettingsRouter.get('/reports/overview', (req, res) => {
  const range = parseRange(req.query.range);
  res.json(buildReportData(range));
});

// ============================================================================
// GET /api/reports/export.csv?range=daily|monthly|yearly
// ============================================================================
reportsAndSettingsRouter.get('/reports/export.csv', (req: AuthenticatedRequest, res) => {
  const range = parseRange(req.query.range);
  const report = buildReportData(range);
  const today = getClinicTodayDate();

  const lines: string[] = [];
  lines.push(['Masud Homeo Chamber Report', `Range: ${range}`, `Generated: ${today}`].map(escapeCsvCell).join(','));
  lines.push('');
  lines.push(['Summary Metric', 'Value'].map(escapeCsvCell).join(','));
  lines.push(['Active Patients', report.summary.totalPatients].map(escapeCsvCell).join(','));
  lines.push(['Visits in Period', report.summary.rangeVisits].map(escapeCsvCell).join(','));
  lines.push(['Income in Period (BDT)', report.summary.rangeIncome].map(escapeCsvCell).join(','));
  lines.push(['Outstanding Dues (BDT)', report.summary.totalOutstandingDue].map(escapeCsvCell).join(','));
  lines.push('');
  lines.push(['Period', 'Patient Visits', 'Income (BDT)'].map(escapeCsvCell).join(','));
  for (const row of report.series) {
    lines.push([row.label, row.patients, row.income].map(escapeCsvCell).join(','));
  }
  lines.push('');
  lines.push(['Top Prescribed Remedy', 'Prescriptions', 'Unique Patients'].map(escapeCsvCell).join(','));
  for (const r of report.topRemedies) {
    lines.push([r.remedy_name, r.count, r.unique_patients].map(escapeCsvCell).join(','));
  }
  lines.push('');
  lines.push(['Reg No', 'Patient Name', 'Mobile', 'Outstanding Due (BDT)', 'Last Payment'].map(escapeCsvCell).join(','));
  for (const d of report.outstandingDues) {
    lines.push(
      [d.registration_no, d.patient_name, d.patient_mobile, d.total_due, d.last_payment_at.slice(0, 10)]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'REPORT_CSV_EXPORTED',
    tableName: 'reports',
    recordId: range,
    ipAddress: req.ip,
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="chamber-report-${range}-${today}.csv"`);
  res.send(lines.join('\r\n'));
});

// ============================================================================
// GET /api/settings
// ============================================================================
reportsAndSettingsRouter.get('/settings', (_req, res) => {
  const settings = db.prepare('SELECT * FROM settings LIMIT 1').get();
  const auditLogs = db
    .prepare('SELECT id, actor_email, actor_role, action, table_name, record_id, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 15')
    .all();
  res.json({ settings, auditLogs });
});

// ============================================================================
// PUT /api/settings
// ============================================================================
reportsAndSettingsRouter.put('/settings', (req: AuthenticatedRequest, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chamber settings.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM settings LIMIT 1').get() as { id: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Chamber settings record not found.' });
    return;
  }

  const d = parsed.data;
  db.prepare(`
    UPDATE settings
    SET chamber_name = ?, chamber_name_bn = ?, doctor_name = ?, doctor_name_bn = ?,
        qualifications = ?, registration_body = ?, chamber_address = ?, chamber_phone = ?,
        logo_url = ?, default_visit_fee = ?, default_follow_up_fee = ?, default_medicine_charge = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    d.chamber_name,
    d.chamber_name_bn,
    d.doctor_name,
    d.doctor_name_bn,
    d.qualifications,
    d.registration_body,
    d.chamber_address,
    d.chamber_phone,
    d.logo_url,
    d.default_visit_fee,
    d.default_follow_up_fee,
    d.default_medicine_charge,
    existing.id
  );

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'SETTINGS_UPDATED',
    tableName: 'settings',
    recordId: existing.id,
    newData: { chamber_name: d.chamber_name, doctor_name: d.doctor_name, has_logo: Boolean(d.logo_url) },
    ipAddress: req.ip,
  });

  const updated = db.prepare('SELECT * FROM settings LIMIT 1').get();
  res.json({ settings: updated });
});

// ============================================================================
// GET /api/settings/backup (One-click full clinic data export, excluding credentials)
// ============================================================================
reportsAndSettingsRouter.get('/settings/backup', (req: AuthenticatedRequest, res) => {
  const today = getClinicTodayDate();

  const backup = {
    exportedAt: new Date().toISOString(),
    exportedBy: req.user?.email,
    settings: db.prepare('SELECT * FROM settings').all(),
    patients: db.prepare('SELECT * FROM patients').all(),
    visits: db.prepare('SELECT * FROM visits').all(),
    case_histories: db.prepare('SELECT * FROM case_histories').all(),
    remedies: db.prepare('SELECT * FROM remedies').all(),
    prescriptions: db.prepare('SELECT * FROM prescriptions').all(),
    prescription_items: db.prepare('SELECT * FROM prescription_items').all(),
    payments: db.prepare('SELECT * FROM payments').all(),
    audit_logs: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500').all(),
  };

  writeAuditLog({
    actorId: req.user?.id,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    action: 'BACKUP_EXPORTED',
    tableName: 'settings',
    recordId: 'full-backup',
    ipAddress: req.ip,
  });

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="masud-homeo-backup-${today}.json"`);
  res.send(JSON.stringify(backup, null, 2));
});
