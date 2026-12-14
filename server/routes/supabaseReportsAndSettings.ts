import { Router } from 'express';
import { z } from 'zod';
import {
  requireSupabaseAuth,
  requireSupabaseRole,
  writeSupabaseAuditLog,
  type SupabaseAuthenticatedRequest,
} from '../authSupabase.ts';
import {
  fetchAllPaginated,
  getClientIp,
  getClinicTodayDate,
  getSupabaseAdmin,
  roundMoney,
  shiftDateDays,
} from '../supabase.ts';

export const supabaseReportsAndSettingsRouter = Router();
supabaseReportsAndSettingsRouter.use(requireSupabaseAuth, requireSupabaseRole('doctor'));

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

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

async function buildSupabaseReportData(range: ReportRange) {
  const supabase = getSupabaseAdmin();
  const todayClinicStr = getClinicTodayDate();
  const [clinicYear, clinicMonth, clinicDay] = todayClinicStr.split('-').map(Number);

  let startDateStr: string;
  if (range === 'daily') {
    startDateStr = shiftDateDays(todayClinicStr, -13);
  } else if (range === 'monthly') {
    const startMonthDate = new Date(Date.UTC(clinicYear, clinicMonth - 1 - 11, 1));
    startDateStr = startMonthDate.toISOString().slice(0, 10);
  } else {
    startDateStr = `${clinicYear - 4}-01-01`;
  }

  const [totalPatientsRes, rangeVisits, allPayments, rxItems] = await Promise.all([
    supabase
      .from('patients')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null),

    fetchAllPaginated<{ visit_date: string }>((from, to) =>
      supabase
        .from('visits')
        .select('visit_date, patients!inner(deleted_at)')
        .is('patients.deleted_at', null)
        .gte('visit_date', startDateStr)
        .order('visit_date', { ascending: true })
        .range(from, to)
    ),

    fetchAllPaginated<Record<string, unknown>>((from, to) =>
      supabase
        .from('payments')
        .select(
          `
          patient_id, paid_amount, due_amount, created_at,
          patients!inner (id, registration_no, name, mobile, deleted_at)
        `
        )
        .is('patients.deleted_at', null)
        .order('created_at', { ascending: false })
        .range(from, to)
    ),

    fetchAllPaginated<Record<string, unknown>>((from, to) =>
      supabase
        .from('prescription_items')
        .select(
          `
          remedy_name,
          prescriptions!inner (
            patient_id,
            patients!inner (deleted_at)
          )
        `
        )
        .is('prescriptions.patients.deleted_at', null)
        .range(from, to)
    ),
  ]);

  if (totalPatientsRes.error) {
    throw new Error(totalPatientsRes.error.message);
  }

  const mergedMap = new Map<string, { label: string; patients: number; income: number }>();
  const clinicAnchorUtc = Date.UTC(clinicYear, clinicMonth - 1, clinicDay);

  if (range === 'daily') {
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(clinicAnchorUtc - i * 86400000).toISOString().slice(0, 10);
      mergedMap.set(d, { label: d.slice(5), patients: 0, income: 0 });
    }
  } else if (range === 'monthly') {
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(clinicYear, clinicMonth - 1 - i, 1));
      const key = d.toISOString().slice(0, 7);
      mergedMap.set(key, { label: key, patients: 0, income: 0 });
    }
  } else {
    for (let i = 4; i >= 0; i -= 1) {
      const key = String(clinicYear - i);
      mergedMap.set(key, { label: key, patients: 0, income: 0 });
    }
  }

  const sliceBucket = (dateStr: string): string => {
    if (range === 'daily') return dateStr.slice(0, 10);
    if (range === 'monthly') return dateStr.slice(0, 7);
    return dateStr.slice(0, 4);
  };

  for (const v of rangeVisits) {
    const bucket = sliceBucket(String(v.visit_date ?? ''));
    const entry = mergedMap.get(bucket);
    if (entry) {
      entry.patients += 1;
    } else if (bucket) {
      mergedMap.set(bucket, {
        label: range === 'daily' ? bucket.slice(5) : bucket,
        patients: 1,
        income: 0,
      });
    }
  }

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
    }
  >();

  for (const pay of allPayments) {
    const paid = Number(pay.paid_amount ?? 0);
    const due = Number(pay.due_amount ?? 0);
    const createdAt = String(pay.created_at ?? '');
    totalOutstandingDue = roundMoney(totalOutstandingDue + due);

    if (createdAt) {
      const clinicDayStr = getClinicTodayDate(new Date(createdAt));
      if (clinicDayStr >= startDateStr) {
        const bucket = sliceBucket(clinicDayStr);
        const entry = mergedMap.get(bucket);
        if (entry) {
          entry.income = roundMoney(entry.income + paid);
        } else if (bucket) {
          mergedMap.set(bucket, {
            label: range === 'daily' ? bucket.slice(5) : bucket,
            patients: 0,
            income: roundMoney(paid),
          });
        }
      }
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
        });
      } else {
        existing.total_due = roundMoney(existing.total_due + due);
        if (createdAt > existing.last_payment_at) {
          existing.last_payment_at = createdAt;
        }
      }
    }
  }

  const series = Array.from(mergedMap.values());
  const rangeVisitsCount = series.reduce((acc, s) => acc + s.patients, 0);
  const rangeIncome = roundMoney(series.reduce((acc, s) => acc + s.income, 0));

  const remedyStats = new Map<string, { count: number; patients: Set<string> }>();
  for (const item of rxItems) {
    const remedyName = String(item.remedy_name ?? '').trim();
    if (!remedyName) continue;
    const rx = (Array.isArray(item.prescriptions)
      ? item.prescriptions[0]
      : item.prescriptions) as Record<string, unknown>;
    const patientId = String(rx?.patient_id ?? '');
    const stat = remedyStats.get(remedyName) ?? { count: 0, patients: new Set<string>() };
    stat.count += 1;
    if (patientId) stat.patients.add(patientId);
    remedyStats.set(remedyName, stat);
  }

  const topRemedies = Array.from(remedyStats.entries())
    .map(([remedy_name, s]) => ({
      remedy_name,
      count: s.count,
      unique_patients: s.patients.size,
    }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.remedy_name.localeCompare(b.remedy_name)))
    .slice(0, 10);

  const outstandingDues = Array.from(duesMap.values()).sort((a, b) => b.total_due - a.total_due);

  return {
    range,
    summary: {
      totalPatients: totalPatientsRes.count ?? 0,
      rangeVisits: rangeVisitsCount,
      rangeIncome,
      totalOutstandingDue,
    },
    series,
    topRemedies,
    outstandingDues,
  };
}

// ============================================================================
// GET /api/reports/overview?range=daily|monthly|yearly
// ============================================================================
supabaseReportsAndSettingsRouter.get('/reports/overview', async (req, res) => {
  try {
    const range = parseRange(req.query.range);
    const report = await buildSupabaseReportData(range);
    res.json(report);
  } catch (err) {
    console.error('Reports overview error:', err);
    res.status(500).json({ error: 'Could not load clinic reports.' });
  }
});

// ============================================================================
// GET /api/reports/export.csv?range=daily|monthly|yearly
// ============================================================================
supabaseReportsAndSettingsRouter.get(
  '/reports/export.csv',
  async (req: SupabaseAuthenticatedRequest, res) => {
    try {
      const range = parseRange(req.query.range);
      const report = await buildSupabaseReportData(range);
      const today = getClinicTodayDate();

      const lines: string[] = [];
      lines.push(
        ['Masud Homeo Chamber Report', `Range: ${range}`, `Generated: ${today}`]
          .map(escapeCsvCell)
          .join(',')
      );
      lines.push('');
      lines.push(['Summary Metric', 'Value'].map(escapeCsvCell).join(','));
      lines.push(['Active Patients', report.summary.totalPatients].map(escapeCsvCell).join(','));
      lines.push(['Visits in Period', report.summary.rangeVisits].map(escapeCsvCell).join(','));
      lines.push(['Income in Period (BDT)', report.summary.rangeIncome].map(escapeCsvCell).join(','));
      lines.push(
        ['Outstanding Dues (BDT)', report.summary.totalOutstandingDue].map(escapeCsvCell).join(',')
      );
      lines.push('');
      lines.push(['Period', 'Patient Visits', 'Income (BDT)'].map(escapeCsvCell).join(','));
      for (const row of report.series) {
        lines.push([row.label, row.patients, row.income].map(escapeCsvCell).join(','));
      }
      lines.push('');
      lines.push(
        ['Top Prescribed Remedy', 'Prescriptions', 'Unique Patients'].map(escapeCsvCell).join(',')
      );
      for (const r of report.topRemedies) {
        lines.push([r.remedy_name, r.count, r.unique_patients].map(escapeCsvCell).join(','));
      }
      lines.push('');
      lines.push(
        ['Reg No', 'Patient Name', 'Mobile', 'Outstanding Due (BDT)', 'Last Payment']
          .map(escapeCsvCell)
          .join(',')
      );
      for (const d of report.outstandingDues) {
        lines.push(
          [
            d.registration_no,
            d.patient_name,
            d.patient_mobile,
            d.total_due,
            d.last_payment_at.slice(0, 10),
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }

      await writeSupabaseAuditLog({
        actor: req.user,
        action: 'REPORT_CSV_EXPORTED',
        tableName: 'reports',
        recordId: range,
        ipAddress: getClientIp(req),
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="chamber-report-${range}-${today}.csv"`);
      res.send(lines.join('\r\n'));
    } catch (err) {
      console.error('CSV export error:', err);
      res.status(500).json({ error: 'Could not export CSV report.' });
    }
  }
);

// ============================================================================
// GET /api/settings
// ============================================================================
supabaseReportsAndSettingsRouter.get('/settings', async (_req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const [settingsRes, auditRes] = await Promise.all([
      supabase.from('settings').select('*').limit(1).maybeSingle(),
      supabase
        .from('audit_logs')
        .select('id, actor_email, actor_role, action, table_name, record_id, created_at')
        .order('created_at', { ascending: false })
        .limit(15),
    ]);

    if (settingsRes.error) throw new Error(settingsRes.error.message);
    if (auditRes.error) throw new Error(auditRes.error.message);

    const s = settingsRes.data;
    const settings = s
      ? {
          ...s,
          default_visit_fee: Number(s.default_visit_fee ?? 500),
          default_follow_up_fee: Number(s.default_follow_up_fee ?? 300),
          default_medicine_charge: Number(s.default_medicine_charge ?? 200),
        }
      : null;

    res.json({
      settings,
      auditLogs: auditRes.data ?? [],
    });
  } catch (err) {
    console.error('Load settings error:', err);
    res.status(500).json({ error: 'Could not load chamber settings.' });
  }
});

// ============================================================================
// PUT /api/settings
// ============================================================================
supabaseReportsAndSettingsRouter.put('/settings', async (req: SupabaseAuthenticatedRequest, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chamber settings.' });
    return;
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: existing, error: fetchErr } = await supabase
      .from('settings')
      .select('id')
      .limit(1)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);

    const d = parsed.data;
    let updated: Record<string, unknown>;

    if (existing) {
      const { data: upd, error: updErr } = await supabase
        .from('settings')
        .update({
          chamber_name: d.chamber_name,
          chamber_name_bn: d.chamber_name_bn,
          doctor_name: d.doctor_name,
          doctor_name_bn: d.doctor_name_bn,
          qualifications: d.qualifications,
          registration_body: d.registration_body,
          chamber_address: d.chamber_address,
          chamber_phone: d.chamber_phone,
          logo_url: d.logo_url,
          default_visit_fee: d.default_visit_fee,
          default_follow_up_fee: d.default_follow_up_fee,
          default_medicine_charge: d.default_medicine_charge,
        })
        .eq('id', existing.id)
        .select('*')
        .single();

      if (updErr) throw new Error(updErr.message);
      updated = upd as Record<string, unknown>;
    } else {
      const { data: ins, error: insErr } = await supabase
        .from('settings')
        .insert({
          chamber_name: d.chamber_name,
          chamber_name_bn: d.chamber_name_bn,
          doctor_name: d.doctor_name,
          doctor_name_bn: d.doctor_name_bn,
          qualifications: d.qualifications,
          registration_body: d.registration_body,
          chamber_address: d.chamber_address,
          chamber_phone: d.chamber_phone,
          logo_url: d.logo_url,
          default_visit_fee: d.default_visit_fee,
          default_follow_up_fee: d.default_follow_up_fee,
          default_medicine_charge: d.default_medicine_charge,
          singleton_guard: true,
        })
        .select('*')
        .single();

      if (insErr) throw new Error(insErr.message);
      updated = ins as Record<string, unknown>;
    }

    await writeSupabaseAuditLog({
      actor: req.user,
      action: 'SETTINGS_UPDATED',
      tableName: 'settings',
      recordId: String(updated.id),
      newData: { chamber_name: d.chamber_name, doctor_name: d.doctor_name, has_logo: Boolean(d.logo_url) },
      ipAddress: getClientIp(req),
    });

    res.json({
      settings: {
        ...updated,
        default_visit_fee: Number(updated.default_visit_fee ?? 500),
        default_follow_up_fee: Number(updated.default_follow_up_fee ?? 300),
        default_medicine_charge: Number(updated.default_medicine_charge ?? 200),
      },
    });
  } catch (err) {
    console.error('Update settings error:', err);
    res.status(500).json({ error: 'Could not update chamber settings.' });
  }
});

// ============================================================================
// GET /api/settings/backup (Full 11-table clinic JSON export, excluding auth secrets)
// ============================================================================
supabaseReportsAndSettingsRouter.get(
  '/settings/backup',
  async (req: SupabaseAuthenticatedRequest, res) => {
    try {
      const supabase = getSupabaseAdmin();
      const today = getClinicTodayDate();

      const [
        settings,
        staffProfiles,
        staffInvites,
        patients,
        visits,
        caseHistories,
        remedies,
        prescriptions,
        prescriptionItems,
        payments,
        auditLogsRes,
      ] = await Promise.all([
        fetchAllPaginated((from, to) => supabase.from('settings').select('*').range(from, to)),
        fetchAllPaginated((from, to) =>
          supabase
            .from('staff_profiles')
            .select('id, email, full_name, role, is_active, created_at, updated_at')
            .range(from, to)
        ),
        fetchAllPaginated((from, to) =>
          supabase
            .from('staff_invites')
            .select('slot, email, full_name, is_active, created_at, updated_at')
            .range(from, to)
        ),
        fetchAllPaginated((from, to) =>
          supabase.from('patients').select('*').order('created_at', { ascending: true }).range(from, to)
        ),
        fetchAllPaginated((from, to) =>
          supabase.from('visits').select('*').order('created_at', { ascending: true }).range(from, to)
        ),
        fetchAllPaginated((from, to) =>
          supabase.from('case_histories').select('*').order('created_at', { ascending: true }).range(from, to)
        ),
        fetchAllPaginated((from, to) =>
          supabase.from('remedies').select('*').order('name', { ascending: true }).range(from, to)
        ),
        fetchAllPaginated((from, to) =>
          supabase.from('prescriptions').select('*').order('created_at', { ascending: true }).range(from, to)
        ),
        fetchAllPaginated((from, to) =>
          supabase.from('prescription_items').select('*').order('sort_order', { ascending: true }).range(from, to)
        ),
        fetchAllPaginated((from, to) =>
          supabase.from('payments').select('*').order('created_at', { ascending: true }).range(from, to)
        ),
        supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(500),
      ]);

      if (auditLogsRes.error) throw new Error(auditLogsRes.error.message);

      const backup = {
        exportedAt: new Date().toISOString(),
        exportedBy: req.user?.email,
        settings,
        staff_profiles: staffProfiles,
        staff_invites: staffInvites,
        patients,
        visits,
        case_histories: caseHistories,
        remedies,
        prescriptions,
        prescription_items: prescriptionItems,
        payments,
        audit_logs: auditLogsRes.data ?? [],
      };

      await writeSupabaseAuditLog({
        actor: req.user,
        action: 'BACKUP_EXPORTED',
        tableName: 'settings',
        recordId: 'full-backup',
        ipAddress: getClientIp(req),
      });

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="masud-homeo-backup-${today}.json"`);
      res.send(JSON.stringify(backup, null, 2));
    } catch (err) {
      console.error('JSON backup error:', err);
      res.status(500).json({ error: 'Could not generate backup export.' });
    }
  }
);
