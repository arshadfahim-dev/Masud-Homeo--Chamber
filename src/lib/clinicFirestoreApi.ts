import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import type {
  AuditLogEntry,
  AuthUser,
  CaseHistoryRecord,
  ChamberInfo,
  ChamberSettings,
  PatientRecord,
  PaymentListItem,
  PaymentMethod,
  PrescriptionItemRecord,
  PrescriptionListItem,
  PrescriptionRecord,
  RemedyRecord,
  ReportRange,
  StaffMember,
  VisitRecord,
} from '@/src/types/clinic';

export const CLINIC_ID = 'masud-homeo-chamber';
export const BOOTSTRAP_DOCTOR_EMAIL = 'mdarshadfahim5@gmail.com';
const CLINIC_TIMEZONE = 'Asia/Dhaka';

const DEFAULT_CHAMBER_SETTINGS: Omit<ChamberSettings, 'id'> = {
  chamber_name: 'Masud Homeo Chamber',
  chamber_name_bn: 'মাসুদ হোমিও চেম্বার',
  doctor_name: 'Dr. Mazharul Islam Masud',
  doctor_name_bn: 'ডা. মাজহারুল ইসলাম মাসুদ',
  qualifications: 'DHMS (Dhaka), BHMS',
  registration_body: 'Bangladesh Homeopathic Board (Reg. No. 24189)',
  chamber_address: 'House 14, Road 6, Dhanmondi, Dhaka-1205, Bangladesh',
  chamber_phone: '+880 1711-000111',
  logo_url: '',
  default_visit_fee: 500,
  default_follow_up_fee: 300,
  default_medicine_charge: 200,
};

const SEED_REMEDIES: Array<[string, string, string]> = [
  ['Aconitum Napellus', 'Monkshood', 'Acute'],
  ['Apis Mellifica', 'Honey Bee', 'Acute'],
  ['Arnica Montana', 'Leopards Bane', 'Trauma & Acute'],
  ['Arsenicum Album', 'White Arsenic', 'Polychrest'],
  ['Belladonna', 'Deadly Nightshade', 'Polychrest'],
  ['Bryonia Alba', 'Wild Hops', 'Polychrest'],
  ['Calcarea Carbonica', 'Calcium Carbonate', 'Constitutional'],
  ['Calendula Officinalis', 'Marigold', 'Antiseptic'],
  ['Cantharis Vesicatoria', 'Spanish Fly', 'Urinary'],
  ['Carbo Vegetabilis', 'Vegetable Charcoal', 'Digestive'],
  ['Causticum', 'Hahnemanns Causticum', 'Chronic'],
  ['Chamomilla', 'German Chamomile', 'Pediatric'],
  ['China Officinalis', 'Cinchona Bark', 'Debility'],
  ['Conium Maculatum', 'Poison Hemlock', 'Glandular'],
  ['Drosera Rotundifolia', 'Sundew', 'Respiratory'],
  ['Dulcamara', 'Bitter-sweet', 'Respiratory'],
  ['Eupatorium Perfoliatum', 'Boneset', 'Fever'],
  ['Ferrum Phosphoricum', 'Iron Phosphate', 'Tissue Salt'],
  ['Gelsemium Sempervirens', 'Yellow Jasmine', 'Acute & Nerve'],
  ['Graphites', 'Black Lead', 'Skin & Constitutional'],
  ['Hepar Sulphuris Calcareum', 'Calcium Sulphide', 'Suppuration'],
  ['Hypericum Perforatum', 'St. Johns Wort', 'Nerve Injury'],
  ['Ignatia Amara', 'St. Ignatius Bean', 'Emotional'],
  ['Ipecacuanha', 'Ipecac Root', 'Respiratory & GI'],
  ['Kali Bichromicum', 'Potassium Dichromate', 'Sinus & Mucous'],
  ['Kali Carbonicum', 'Potassium Carbonate', 'Constitutional'],
  ['Lachesis Mutus', 'Bushmaster Venom', 'Constitutional'],
  ['Ledum Palustre', 'Marsh Tea', 'Joint & Puncture'],
  ['Lycopodium Clavatum', 'Club Moss', 'Polychrest'],
  ['Magnesia Phosphorica', 'Magnesium Phosphate', 'Spasmodic'],
  ['Mercurius Solubilis', 'Quicksilver', 'Polychrest'],
  ['Natrum Muriaticum', 'Common Salt', 'Polychrest'],
  ['Nux Vomica', 'Poison Nut', 'Polychrest'],
  ['Phosphorus', 'Phosphorus', 'Polychrest'],
  ['Podophyllum Peltatum', 'May Apple', 'Gastrointestinal'],
  ['Pulsatilla Nigricans', 'Wind Flower', 'Polychrest'],
  ['Rhus Toxicodendron', 'Poison Ivy', 'Musculoskeletal'],
  ['Ruta Graveolens', 'Rue', 'Tendon & Eye'],
  ['Sepia Officinalis', 'Cuttlefish Ink', 'Constitutional'],
  ['Silicea Terra', 'Pure Flint', 'Constitutional'],
  ['Spongia Tosta', 'Roasted Sponge', 'Respiratory'],
  ['Staphysagria', 'Stavesacre', 'Emotional & Surgical'],
  ['Sulphur', 'Brimstone', 'Polychrest'],
  ['Thuja Occidentalis', 'Arbor Vitae', 'Sycotic'],
];

export function getClinicTodayDate(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: CLINIC_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.length > 0) return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function toNullableIso(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return toIsoString(val);
}

function getDhakaDateFromIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return getClinicTodayDate(d);
}

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function isPermissionDenied(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const msg = (err as { message?: string }).message || '';
  return code === 'permission-denied' || msg.includes('Missing or insufficient permissions');
}

function isValidLogoUrl(val: string): boolean {
  if (val === '') return true;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(val)) return true;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function writeAuditLog(params: {
  user: AuthUser;
  action: string;
  tableName: string;
  recordId: string;
}): Promise<void> {
  const logId = makeId();
  const path = `audit_logs/${logId}`;
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      actor_id: params.user.id,
      actor_email: params.user.email.toLowerCase().slice(0, 150),
      actor_role: params.user.role,
      action: params.action.slice(0, 100),
      table_name: params.tableName.slice(0, 60),
      record_id: params.recordId.slice(0, 128),
      clinicId: CLINIC_ID,
      created_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function ensureCounterDoc(): Promise<void> {
  const counterRef = doc(db, 'counters', 'sequences');
  try {
    const snap = await getDoc(counterRef);
    if (!snap.exists()) {
      await setDoc(counterRef, {
        patients_seq: 0,
        prescriptions_seq: 0,
        payments_seq: 0,
        clinicId: CLINIC_ID,
        updated_at: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'counters/sequences');
  }
}

async function ensureClinicSeededForDoctor(): Promise<void> {
  const settingsRef = doc(db, 'settings', 'chamber');
  let settingsSnap;
  try {
    settingsSnap = await getDoc(settingsRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'settings/chamber');
  }

  if (!settingsSnap.exists()) {
    try {
      await setDoc(settingsRef, {
        ...DEFAULT_CHAMBER_SETTINGS,
        clinicId: CLINIC_ID,
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'settings/chamber');
    }

    await ensureCounterDoc();

    try {
      const remCheck = await getDocs(
        query(collection(db, 'remedies'), where('clinicId', '==', CLINIC_ID), limit(1))
      );
      if (remCheck.empty) {
        const batch = writeBatch(db);
        SEED_REMEDIES.forEach(([name, commonName, category], idx) => {
          const id = `rem-${String(idx + 1).padStart(2, '0')}`;
          batch.set(doc(db, 'remedies', id), {
            name,
            common_name: commonName,
            category,
            available_potencies: '["6C","30C","200C","1M","10M"]',
            clinicId: CLINIC_ID,
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
        });
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'remedies');
    }
  } else {
    await ensureCounterDoc();
  }
}

export async function resolveClinicStaffUser(fbUser: FirebaseUser): Promise<AuthUser> {
  if (!fbUser.email || !fbUser.emailVerified) {
    throw new Error('Please sign in with a verified Google email account.');
  }

  const normalizedEmail = fbUser.email.trim().toLowerCase();
  const staffRef = doc(db, 'staff_users', fbUser.uid);

  if (normalizedEmail === BOOTSTRAP_DOCTOR_EMAIL) {
    let staffSnap;
    try {
      staffSnap = await getDoc(staffRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `staff_users/${fbUser.uid}`);
    }

    const displayName = (fbUser.displayName || 'Dr. Mazharul Islam Masud').trim().slice(0, 100);
    const safeName = displayName.length >= 2 ? displayName : 'Dr. Mazharul Islam Masud';

    if (!staffSnap.exists()) {
      try {
        await setDoc(staffRef, {
          uid: fbUser.uid,
          email: normalizedEmail,
          full_name: safeName,
          role: 'doctor',
          is_active: true,
          clinicId: CLINIC_ID,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `staff_users/${fbUser.uid}`);
      }
    }

    await ensureClinicSeededForDoctor();

    const finalData = staffSnap.exists() ? staffSnap.data() : { full_name: safeName };
    return {
      id: fbUser.uid,
      email: normalizedEmail,
      fullName: String(finalData.full_name || safeName),
      role: 'doctor',
    };
  }

  // Assistant check via staff_invites/assistant
  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'staff_invites', 'assistant'));
  } catch (error) {
    if (isPermissionDenied(error)) {
      throw new Error(
        'This Google account is not authorized for this chamber. Ask Dr. Masud to add your Gmail in Settings.'
      );
    }
    handleFirestoreError(error, OperationType.GET, 'staff_invites/assistant');
  }

  if (!inviteSnap.exists()) {
    throw new Error(
      'This Google account is not authorized for this chamber. Ask Dr. Masud to add your Gmail in Settings.'
    );
  }

  const invite = inviteSnap.data();
  if (!invite.is_active) {
    throw new Error('Your Assistant access is currently deactivated by the Doctor.');
  }
  if (String(invite.email || '').toLowerCase() !== normalizedEmail) {
    throw new Error('This Google account does not match the invited Assistant email.');
  }

  let staffSnap;
  try {
    staffSnap = await getDoc(staffRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `staff_users/${fbUser.uid}`);
  }

  const invitedName = String(invite.full_name || fbUser.displayName || 'Chamber Assistant').trim().slice(0, 100);
  const safeName = invitedName.length >= 2 ? invitedName : 'Chamber Assistant';

  if (!staffSnap.exists()) {
    try {
      await setDoc(staffRef, {
        uid: fbUser.uid,
        email: normalizedEmail,
        full_name: safeName,
        role: 'receptionist',
        is_active: true,
        clinicId: CLINIC_ID,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `staff_users/${fbUser.uid}`);
    }
  } else if (!staffSnap.data().is_active) {
    throw new Error('Your Assistant account is currently deactivated by the Doctor.');
  }

  await ensureCounterDoc();

  const resolvedName = staffSnap.exists() ? String(staffSnap.data().full_name || safeName) : safeName;
  return {
    id: fbUser.uid,
    email: normalizedEmail,
    fullName: resolvedName,
    role: 'receptionist',
  };
}

export async function fetchChamberSettings(): Promise<ChamberSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'chamber'));
    if (!snap.exists()) {
      return { id: 'chamber', ...DEFAULT_CHAMBER_SETTINGS };
    }
    const d = snap.data();
    return {
      id: snap.id,
      chamber_name: String(d.chamber_name || DEFAULT_CHAMBER_SETTINGS.chamber_name),
      chamber_name_bn: String(d.chamber_name_bn || DEFAULT_CHAMBER_SETTINGS.chamber_name_bn),
      doctor_name: String(d.doctor_name || DEFAULT_CHAMBER_SETTINGS.doctor_name),
      doctor_name_bn: String(d.doctor_name_bn || DEFAULT_CHAMBER_SETTINGS.doctor_name_bn),
      qualifications: String(d.qualifications || DEFAULT_CHAMBER_SETTINGS.qualifications),
      registration_body: String(d.registration_body || DEFAULT_CHAMBER_SETTINGS.registration_body),
      chamber_address: String(d.chamber_address || DEFAULT_CHAMBER_SETTINGS.chamber_address),
      chamber_phone: String(d.chamber_phone || DEFAULT_CHAMBER_SETTINGS.chamber_phone),
      logo_url: String(d.logo_url || ''),
      default_visit_fee: Number(d.default_visit_fee ?? DEFAULT_CHAMBER_SETTINGS.default_visit_fee),
      default_follow_up_fee: Number(d.default_follow_up_fee ?? DEFAULT_CHAMBER_SETTINGS.default_follow_up_fee),
      default_medicine_charge: Number(d.default_medicine_charge ?? DEFAULT_CHAMBER_SETTINGS.default_medicine_charge),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'settings/chamber');
  }
}

export async function fetchChamberInfo(): Promise<ChamberInfo> {
  const s = await fetchChamberSettings();
  return {
    chamber_name: s.chamber_name,
    chamber_name_bn: s.chamber_name_bn,
    doctor_name: s.doctor_name,
    doctor_name_bn: s.doctor_name_bn,
    qualifications: s.qualifications,
    chamber_address: s.chamber_address,
    chamber_phone: s.chamber_phone,
  };
}

async function listPatients(): Promise<PatientRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'patients'), where('clinicId', '==', CLINIC_ID), limit(1000))
    );
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        registration_no: String(d.registration_no || ''),
        name: String(d.name || ''),
        age: Number(d.age ?? 0),
        gender: (d.gender as PatientRecord['gender']) || 'male',
        mobile: String(d.mobile || ''),
        address: String(d.address || ''),
        occupation: String(d.occupation || ''),
        chief_complaint: String(d.chief_complaint || ''),
        deleted_at: toNullableIso(d.deleted_at),
        created_at: toIsoString(d.created_at),
        updated_at: toIsoString(d.updated_at),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'patients');
  }
}

async function listVisits(): Promise<VisitRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'visits'), where('clinicId', '==', CLINIC_ID), limit(1500))
    );
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        patient_id: String(d.patient_id || ''),
        visit_date: String(d.visit_date || ''),
        visit_type: (d.visit_type as VisitRecord['visit_type']) || 'new',
        queue_status: (d.queue_status as VisitRecord['queue_status']) || 'waiting',
        token_number: Number(d.token_number ?? 1),
        notes: String(d.notes || ''),
        created_at: toIsoString(d.created_at),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'visits');
  }
}

async function listPrescriptions(): Promise<PrescriptionRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'prescriptions'), where('clinicId', '==', CLINIC_ID), limit(1500))
    );
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      const rawItems = Array.isArray(d.items) ? d.items : [];
      const items: PrescriptionItemRecord[] = rawItems
        .map((it: Record<string, unknown>, idx: number) => ({
          id: String(it.id || `${docSnap.id}-${idx}`),
          prescription_id: docSnap.id,
          remedy_name: String(it.remedy_name || ''),
          potency: String(it.potency || ''),
          dose: String(it.dose || ''),
          instructions: String(it.instructions || ''),
          duration: String(it.duration || ''),
          sort_order: Number(it.sort_order ?? idx + 1),
        }))
        .sort((a, b) => a.sort_order - b.sort_order);

      return {
        id: docSnap.id,
        prescription_no: String(d.prescription_no || ''),
        visit_id: String(d.visit_id || ''),
        patient_id: String(d.patient_id || ''),
        diagnosis: String(d.diagnosis || ''),
        advice: String(d.advice || ''),
        next_follow_up_date: d.next_follow_up_date ? String(d.next_follow_up_date) : null,
        created_at: toIsoString(d.created_at),
        items,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'prescriptions');
  }
}

async function listPayments(): Promise<Array<PaymentListItem extends never ? never : {
  id: string;
  receipt_no: string;
  visit_id: string | null;
  patient_id: string;
  visit_fee: number;
  medicine_charge: number;
  discount: number;
  total_amount: number;
  paid_amount: number;
  due_amount: number;
  payment_method: PaymentMethod;
  notes: string;
  received_by: string;
  created_at: string;
  updated_at: string;
}>> {
  try {
    const snap = await getDocs(
      query(collection(db, 'payments'), where('clinicId', '==', CLINIC_ID), limit(1500))
    );
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        receipt_no: String(d.receipt_no || ''),
        visit_id: d.visit_id ? String(d.visit_id) : null,
        patient_id: String(d.patient_id || ''),
        visit_fee: Number(d.visit_fee ?? 0),
        medicine_charge: Number(d.medicine_charge ?? 0),
        discount: Number(d.discount ?? 0),
        total_amount: Number(d.total_amount ?? 0),
        paid_amount: Number(d.paid_amount ?? 0),
        due_amount: Number(d.due_amount ?? 0),
        payment_method: (d.payment_method as PaymentMethod) || 'cash',
        notes: String(d.notes || ''),
        received_by: String(d.received_by || ''),
        created_at: toIsoString(d.created_at),
        updated_at: toIsoString(d.updated_at),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'payments');
  }
}

async function listRemedies(): Promise<RemedyRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'remedies'), where('clinicId', '==', CLINIC_ID), limit(300))
    );
    return snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          name: String(d.name || ''),
          common_name: String(d.common_name || ''),
          category: String(d.category || ''),
          available_potencies: String(d.available_potencies || '["6C","30C","200C","1M","10M"]'),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'remedies');
  }
}

async function nextSequentialNumber(field: 'patients_seq' | 'prescriptions_seq' | 'payments_seq', prefix: string): Promise<string> {
  const counterRef = doc(db, 'counters', 'sequences');
  try {
    const nextNum = await runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      const current = snap.exists() ? snap.data() : { patients_seq: 0, prescriptions_seq: 0, payments_seq: 0 };
      const updated = {
        patients_seq: Number(current.patients_seq ?? 0),
        prescriptions_seq: Number(current.prescriptions_seq ?? 0),
        payments_seq: Number(current.payments_seq ?? 0),
        clinicId: CLINIC_ID,
        updated_at: serverTimestamp(),
      };
      updated[field] += 1;
      if (snap.exists()) {
        tx.update(counterRef, updated);
      } else {
        tx.set(counterRef, updated);
      }
      return updated[field];
    });
    return `${prefix}-${String(nextNum).padStart(4, '0')}`;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'counters/sequences');
  }
}

function parseRegNumber(regNo: string): number {
  const n = Number.parseInt(regNo.replace(/^HC-/i, ''), 10);
  return Number.isFinite(n) ? n : 0;
}

function parseBody(init?: RequestInit): Record<string, unknown> {
  if (!init?.body || typeof init.body !== 'string') return {};
  try {
    return JSON.parse(init.body) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function buildReportsData(
  range: ReportRange,
  patients: PatientRecord[],
  visits: VisitRecord[],
  prescriptions: PrescriptionRecord[],
  payments: Array<{
    patient_id: string;
    paid_amount: number;
    due_amount: number;
    created_at: string;
  }>
) {
  const activePatients = patients.filter((p) => !p.deleted_at);
  const patientMap = new Map(activePatients.map((p) => [p.id, p]));

  const todayStr = getClinicTodayDate();
  const [clinicYear, clinicMonth, clinicDay] = todayStr.split('-').map(Number);
  const clinicAnchorUtc = Date.UTC(clinicYear, clinicMonth - 1, clinicDay);

  const mergedMap = new Map<string, { label: string; patients: number; income: number }>();
  let minBucket = '';

  if (range === 'daily') {
    for (let i = 13; i >= 0; i--) {
      const d = new Date(clinicAnchorUtc - i * 86400000).toISOString().slice(0, 10);
      if (!minBucket) minBucket = d;
      mergedMap.set(d, { label: d.slice(5), patients: 0, income: 0 });
    }
  } else if (range === 'monthly') {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(clinicYear, clinicMonth - 1 - i, 1));
      const key = d.toISOString().slice(0, 7);
      if (!minBucket) minBucket = key;
      mergedMap.set(key, { label: key, patients: 0, income: 0 });
    }
  } else {
    for (let i = 4; i >= 0; i--) {
      const key = String(clinicYear - i);
      if (!minBucket) minBucket = key;
      mergedMap.set(key, { label: key, patients: 0, income: 0 });
    }
  }

  for (const v of visits) {
    if (!patientMap.has(v.patient_id)) continue;
    const bucket =
      range === 'daily' ? v.visit_date.slice(0, 10) : range === 'monthly' ? v.visit_date.slice(0, 7) : v.visit_date.slice(0, 4);
    if (bucket < minBucket) continue;
    const existing = mergedMap.get(bucket);
    if (existing) {
      existing.patients += 1;
    } else {
      mergedMap.set(bucket, {
        label: range === 'daily' ? bucket.slice(5) : bucket,
        patients: 1,
        income: 0,
      });
    }
  }

  for (const pay of payments) {
    if (!patientMap.has(pay.patient_id)) continue;
    const payDate = getDhakaDateFromIso(pay.created_at);
    const bucket =
      range === 'daily' ? payDate.slice(0, 10) : range === 'monthly' ? payDate.slice(0, 7) : payDate.slice(0, 4);
    if (bucket < minBucket) continue;
    const existing = mergedMap.get(bucket);
    if (existing) {
      existing.income = roundMoney(existing.income + Number(pay.paid_amount || 0));
    } else {
      mergedMap.set(bucket, {
        label: range === 'daily' ? bucket.slice(5) : bucket,
        patients: 0,
        income: roundMoney(Number(pay.paid_amount || 0)),
      });
    }
  }

  const series = Array.from(mergedMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, val]) => val);

  const rangeVisits = series.reduce((acc, s) => acc + s.patients, 0);
  const rangeIncome = roundMoney(series.reduce((acc, s) => acc + s.income, 0));

  let totalOutstandingDue = 0;
  const dueByPatient = new Map<string, { total_due: number; last_payment_at: string }>();
  for (const pay of payments) {
    if (!patientMap.has(pay.patient_id)) continue;
    const due = Number(pay.due_amount || 0);
    totalOutstandingDue = roundMoney(totalOutstandingDue + due);
    if (due > 0) {
      const prev = dueByPatient.get(pay.patient_id);
      const last = prev && prev.last_payment_at > pay.created_at ? prev.last_payment_at : pay.created_at;
      dueByPatient.set(pay.patient_id, {
        total_due: roundMoney((prev?.total_due ?? 0) + due),
        last_payment_at: last,
      });
    }
  }

  const outstandingDues = Array.from(dueByPatient.entries())
    .map(([pid, info]) => {
      const p = patientMap.get(pid)!;
      return {
        patient_id: pid,
        registration_no: p.registration_no,
        patient_name: p.name,
        patient_mobile: p.mobile,
        total_due: info.total_due,
        last_payment_at: info.last_payment_at,
      };
    })
    .filter((d) => d.total_due > 0)
    .sort((a, b) => b.total_due - a.total_due);

  const remedyStats = new Map<string, { count: number; patients: Set<string> }>();
  for (const rx of prescriptions) {
    if (!patientMap.has(rx.patient_id)) continue;
    for (const item of rx.items) {
      const key = item.remedy_name.trim();
      if (!key) continue;
      const entry = remedyStats.get(key) || { count: 0, patients: new Set<string>() };
      entry.count += 1;
      entry.patients.add(rx.patient_id);
      remedyStats.set(key, entry);
    }
  }

  const topRemedies = Array.from(remedyStats.entries())
    .map(([remedy_name, st]) => ({
      remedy_name,
      count: st.count,
      unique_patients: st.patients.size,
    }))
    .sort((a, b) => b.count - a.count || a.remedy_name.localeCompare(b.remedy_name))
    .slice(0, 10);

  return {
    range,
    summary: {
      totalPatients: activePatients.length,
      rangeVisits,
      rangeIncome,
      totalOutstandingDue,
    },
    series,
    topRemedies,
    outstandingDues,
  };
}

export async function handleClinicApiRequest(
  rawUrl: string,
  init: RequestInit | undefined,
  user: AuthUser
): Promise<Response> {
  const url = new URL(rawUrl, 'http://localhost');
  const pathname = url.pathname;
  const method = (init?.method || 'GET').toUpperCase();
  const body = parseBody(init);

  // --------------------------------------------------------------------------
  // GET /api/chamber/summary
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/chamber/summary') {
    const today = getClinicTodayDate();
    const [patients, visits, remedies, chamber] = await Promise.all([
      listPatients(),
      listVisits(),
      listRemedies(),
      fetchChamberInfo(),
    ]);
    const activeIds = new Set(patients.filter((p) => !p.deleted_at).map((p) => p.id));
    const todayQueue = visits.filter((v) => v.visit_date === today && activeIds.has(v.patient_id)).length;
    return jsonResponse({
      role: user.role,
      chamber,
      counts: {
        patients: activeIds.size,
        todayQueue,
        remedies: remedies.length,
      },
    });
  }

  // --------------------------------------------------------------------------
  // GET /api/dashboard
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/dashboard') {
    const today = getClinicTodayDate();
    const [patients, visits, payments, prescriptions, chamber] = await Promise.all([
      listPatients(),
      listVisits(),
      listPayments(),
      listPrescriptions(),
      fetchChamberInfo(),
    ]);

    const activePatients = patients.filter((p) => !p.deleted_at);
    const patientMap = new Map(activePatients.map((p) => [p.id, p]));

    const todayVisits = visits
      .filter((v) => v.visit_date === today && patientMap.has(v.patient_id))
      .sort((a, b) => a.token_number - b.token_number || a.created_at.localeCompare(b.created_at));

    const queue = todayVisits.map((v) => {
      const p = patientMap.get(v.patient_id)!;
      return {
        visit_id: v.id,
        patient_id: p.id,
        visit_date: v.visit_date,
        visit_type: v.visit_type,
        queue_status: v.queue_status,
        token_number: v.token_number,
        notes: v.notes,
        registration_no: p.registration_no,
        name: p.name,
        age: p.age,
        gender: p.gender,
        mobile: p.mobile,
        chief_complaint: p.chief_complaint,
      };
    });

    const todayIncome = roundMoney(
      payments
        .filter((pay) => patientMap.has(pay.patient_id) && getDhakaDateFromIso(pay.created_at) === today)
        .reduce((sum, pay) => sum + Number(pay.paid_amount || 0), 0)
    );

    const [y, m, d] = today.split('-').map(Number);
    const sevenDaysAgo = new Date(Date.UTC(y, m - 1, d) - 7 * 86400000).toISOString().slice(0, 10);
    const queuedTodayPatientIds = new Set(todayVisits.map((v) => v.patient_id));

    const followUpReminders = prescriptions
      .filter(
        (pr) =>
          pr.next_follow_up_date &&
          pr.next_follow_up_date <= today &&
          pr.next_follow_up_date >= sevenDaysAgo &&
          patientMap.has(pr.patient_id)
      )
      .sort((a, b) => String(b.next_follow_up_date).localeCompare(String(a.next_follow_up_date)))
      .slice(0, 15)
      .map((pr) => {
        const p = patientMap.get(pr.patient_id)!;
        return {
          prescription_id: pr.id,
          prescription_no: pr.prescription_no,
          diagnosis: pr.diagnosis,
          next_follow_up_date: pr.next_follow_up_date!,
          patient_id: p.id,
          registration_no: p.registration_no,
          name: p.name,
          mobile: p.mobile,
          already_queued_today: queuedTodayPatientIds.has(p.id) ? 1 : 0,
        };
      });

    return jsonResponse({
      today,
      stats: {
        totalToday: todayVisits.length,
        newToday: todayVisits.filter((v) => v.visit_type === 'new').length,
        followUpToday: todayVisits.filter((v) => v.visit_type === 'follow_up').length,
        todayIncome,
      },
      queue,
      followUpReminders,
      chamber,
    });
  }

  // --------------------------------------------------------------------------
  // Staff & Assistant Invite Management (Doctor only)
  // --------------------------------------------------------------------------
  if (pathname === '/api/auth/staff' && method === 'GET') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Only the Doctor can view staff accounts.' }, 403);
    }

    let staffDocs: StaffMember[] = [];
    try {
      const snap = await getDocs(
        query(collection(db, 'staff_users'), where('clinicId', '==', CLINIC_ID), limit(20))
      );
      staffDocs = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          email: String(d.email || ''),
          full_name: String(d.full_name || ''),
          role: (d.role as StaffMember['role']) || 'receptionist',
          is_active: d.is_active ? 1 : 0,
          email_verified: 1,
          created_at: toIsoString(d.created_at),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'staff_users');
    }

    try {
      const inviteSnap = await getDoc(doc(db, 'staff_invites', 'assistant'));
      if (inviteSnap.exists()) {
        const inv = inviteSnap.data();
        const invEmail = String(inv.email || '').toLowerCase();
        const existingAssistant = staffDocs.find(
          (s) => s.role === 'receptionist' && s.email.toLowerCase() === invEmail
        );
        if (existingAssistant) {
          existingAssistant.is_active = inv.is_active ? 1 : 0;
          existingAssistant.full_name = String(inv.full_name || existingAssistant.full_name);
        } else {
          staffDocs.push({
            id: 'assistant',
            email: invEmail,
            full_name: String(inv.full_name || 'Chamber Assistant'),
            role: 'receptionist',
            is_active: inv.is_active ? 1 : 0,
            email_verified: 0,
            created_at: toIsoString(inv.created_at),
          });
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, 'staff_invites/assistant');
    }

    return jsonResponse({ staff: staffDocs });
  }

  if (pathname === '/api/auth/staff' && method === 'POST') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Only the Doctor can invite an Assistant.' }, 403);
    }
    const fullName = String(body.fullName || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    if (fullName.length < 2 || fullName.length > 100) {
      return jsonResponse({ error: 'Please enter the assistant full name (min 2 chars).' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) {
      return jsonResponse({ error: 'Please enter a valid Google email address.' }, 400);
    }
    if (email === BOOTSTRAP_DOCTOR_EMAIL || email === user.email.toLowerCase()) {
      return jsonResponse({ error: 'This email belongs to the Doctor account.' }, 409);
    }

    const inviteRef = doc(db, 'staff_invites', 'assistant');
    let existingInvite;
    try {
      existingInvite = await getDoc(inviteRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, 'staff_invites/assistant');
    }
    if (existingInvite.exists()) {
      return jsonResponse(
        { error: 'Only one assistant account is allowed. Remove the existing assistant first.' },
        409
      );
    }

    try {
      await setDoc(inviteRef, {
        email,
        full_name: fullName,
        is_active: true,
        clinicId: CLINIC_ID,
        created_by: user.id,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'staff_invites/assistant');
    }

    await writeAuditLog({
      user,
      action: 'ASSISTANT_INVITED',
      tableName: 'staff_invites',
      recordId: 'assistant',
    });

    return jsonResponse(
      {
        staff: {
          id: 'assistant',
          email,
          full_name: fullName,
          role: 'receptionist',
          is_active: 1,
          email_verified: 0,
        },
      },
      201
    );
  }

  const staffMatch = pathname.match(/^\/api\/auth\/staff\/([^/]+)$/);
  if (staffMatch && method === 'PATCH') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Only the Doctor can update assistant access.' }, 403);
    }
    const targetId = decodeURIComponent(staffMatch[1]);
    const isActive = Boolean(body.isActive);

    const inviteRef = doc(db, 'staff_invites', 'assistant');
    try {
      const invSnap = await getDoc(inviteRef);
      if (invSnap.exists()) {
        await updateDoc(inviteRef, {
          is_active: isActive,
          updated_at: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'staff_invites/assistant');
    }

    if (targetId !== 'assistant' && targetId !== user.id) {
      try {
        const userRef = doc(db, 'staff_users', targetId);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists() && userSnap.data().role === 'receptionist') {
          await updateDoc(userRef, {
            is_active: isActive,
            updated_at: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `staff_users/${targetId}`);
      }
    }

    await writeAuditLog({
      user,
      action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      tableName: 'staff_invites',
      recordId: targetId,
    });

    return jsonResponse({ ok: true });
  }

  if (staffMatch && method === 'DELETE') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Only the Doctor can remove assistant access.' }, 403);
    }
    const targetId = decodeURIComponent(staffMatch[1]);

    try {
      await deleteDoc(doc(db, 'staff_invites', 'assistant'));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'staff_invites/assistant');
    }

    if (targetId !== 'assistant' && targetId !== user.id) {
      try {
        const userRef = doc(db, 'staff_users', targetId);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists() && userSnap.data().role === 'receptionist') {
          await deleteDoc(userRef);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `staff_users/${targetId}`);
      }
    } else {
      // Also clean up any signed-in receptionist profile docs
      try {
        const snap = await getDocs(
          query(collection(db, 'staff_users'), where('clinicId', '==', CLINIC_ID), limit(20))
        );
        for (const docSnap of snap.docs) {
          if (docSnap.data().role === 'receptionist' && docSnap.id !== user.id) {
            await deleteDoc(docSnap.ref);
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, 'staff_users');
      }
    }

    await writeAuditLog({
      user,
      action: 'ASSISTANT_REMOVED',
      tableName: 'staff_invites',
      recordId: targetId,
    });

    return jsonResponse({ ok: true });
  }

  // --------------------------------------------------------------------------
  // Patients Endpoints
  // --------------------------------------------------------------------------
  if (pathname === '/api/patients' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const limitParam = Number.parseInt(url.searchParams.get('limit') || '50', 10);
    const maxLimit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 50;

    const [patients, visits, payments] = await Promise.all([
      listPatients(),
      listVisits(),
      listPayments(),
    ]);

    const visitStats = new Map<string, { count: number; lastDate: string | null }>();
    for (const v of visits) {
      const prev = visitStats.get(v.patient_id) || { count: 0, lastDate: null };
      prev.count += 1;
      if (!prev.lastDate || v.visit_date > prev.lastDate) prev.lastDate = v.visit_date;
      visitStats.set(v.patient_id, prev);
    }

    const dueStats = new Map<string, number>();
    for (const pay of payments) {
      dueStats.set(pay.patient_id, roundMoney((dueStats.get(pay.patient_id) ?? 0) + pay.due_amount));
    }

    let list = patients.filter((p) => !p.deleted_at);
    if (q.length > 0) {
      list = list.filter(
        (p) =>
          p.registration_no.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          p.mobile.toLowerCase().includes(q)
      );
      list.sort((a, b) => {
        const aStarts = a.registration_no.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.registration_no.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return parseRegNumber(b.registration_no) - parseRegNumber(a.registration_no);
      });
    } else {
      list.sort(
        (a, b) =>
          parseRegNumber(b.registration_no) - parseRegNumber(a.registration_no) ||
          b.created_at.localeCompare(a.created_at)
      );
    }

    const enriched = list.slice(0, maxLimit).map((p) => {
      const vs = visitStats.get(p.id);
      return {
        ...p,
        visit_count: vs?.count ?? 0,
        last_visit_date: vs?.lastDate ?? null,
        total_due: dueStats.get(p.id) ?? 0,
      };
    });

    return jsonResponse({ patients: enriched });
  }

  if (pathname === '/api/patients' && method === 'POST') {
    const name = String(body.name || '').trim();
    const age = Number(body.age);
    const gender = String(body.gender || '') as PatientRecord['gender'];
    const mobile = String(body.mobile || '').trim();
    const address = String(body.address || '').trim().slice(0, 250);
    const occupation = String(body.occupation || '').trim().slice(0, 120);
    const chief_complaint = String(body.chief_complaint || '').trim().slice(0, 500);
    const addToQueue = body.addToQueue !== false;

    if (name.length < 2 || name.length > 120) {
      return jsonResponse({ error: 'Name is required (min 2 characters).' }, 400);
    }
    if (!Number.isInteger(age) || age < 0 || age > 130) {
      return jsonResponse({ error: 'Valid age (0-130) is required.' }, 400);
    }
    if (!['male', 'female', 'other'].includes(gender)) {
      return jsonResponse({ error: 'Valid gender is required.' }, 400);
    }
    if (mobile.length < 6 || mobile.length > 25) {
      return jsonResponse({ error: 'Valid mobile number is required.' }, 400);
    }

    const registrationNo = await nextSequentialNumber('patients_seq', 'HC');
    const patientId = makeId();
    const nowIso = new Date().toISOString();

    try {
      await setDoc(doc(db, 'patients', patientId), {
        registration_no: registrationNo,
        name,
        age,
        gender,
        mobile,
        address,
        occupation,
        chief_complaint,
        deleted_at: null,
        clinicId: CLINIC_ID,
        created_by: user.id,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `patients/${patientId}`);
    }

    await writeAuditLog({
      user,
      action: 'PATIENT_CREATED',
      tableName: 'patients',
      recordId: patientId,
    });

    let createdVisit: VisitRecord | null = null;
    if (addToQueue) {
      const today = getClinicTodayDate();
      const existingVisits = await listVisits();
      const maxToken = existingVisits
        .filter((v) => v.visit_date === today)
        .reduce((max, v) => Math.max(max, v.token_number), 0);
      const tokenNumber = maxToken + 1;
      const visitId = makeId();

      try {
        await setDoc(doc(db, 'visits', visitId), {
          patient_id: patientId,
          visit_date: today,
          visit_type: 'new',
          queue_status: 'waiting',
          token_number: tokenNumber,
          notes: chief_complaint,
          clinicId: CLINIC_ID,
          created_by: user.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `visits/${visitId}`);
      }

      await writeAuditLog({
        user,
        action: 'VISIT_CREATED',
        tableName: 'visits',
        recordId: visitId,
      });

      createdVisit = {
        id: visitId,
        patient_id: patientId,
        visit_date: today,
        visit_type: 'new',
        queue_status: 'waiting',
        token_number: tokenNumber,
        notes: chief_complaint,
        created_at: nowIso,
      };
    }

    const patient: PatientRecord = {
      id: patientId,
      registration_no: registrationNo,
      name,
      age,
      gender,
      mobile,
      address,
      occupation,
      chief_complaint,
      deleted_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    return jsonResponse({ patient, visit: createdVisit }, 201);
  }

  const patientIdMatch = pathname.match(/^\/api\/patients\/([^/]+)$/);
  if (patientIdMatch && method === 'GET') {
    const key = decodeURIComponent(patientIdMatch[1]).trim();
    const allPatients = await listPatients();
    const patient = allPatients.find(
      (p) => !p.deleted_at && (p.id === key || p.registration_no.toLowerCase() === key.toLowerCase())
    );
    if (!patient) {
      return jsonResponse({ error: 'Patient not found.' }, 404);
    }

    const [allVisits, allRx, allPayments, chSnap] = await Promise.all([
      listVisits(),
      listPrescriptions(),
      listPayments(),
      getDocs(query(collection(db, 'case_histories'), where('clinicId', '==', CLINIC_ID), limit(1500)))
        .catch((error) => handleFirestoreError(error, OperationType.LIST, 'case_histories')),
    ]);

    const chVisitIds = new Set(chSnap.docs.map((d) => String(d.data().visit_id || d.id)));
    const patientRx = allRx
      .filter((r) => r.patient_id === patient.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const rxVisitIds = new Set(patientRx.map((r) => r.visit_id));

    const visits = allVisits
      .filter((v) => v.patient_id === patient.id)
      .sort(
        (a, b) =>
          b.visit_date.localeCompare(a.visit_date) ||
          b.token_number - a.token_number ||
          b.created_at.localeCompare(a.created_at)
      )
      .map((v) => ({
        ...v,
        has_case_history: chVisitIds.has(v.id) ? 1 : 0,
        has_prescription: rxVisitIds.has(v.id) ? 1 : 0,
      }));

    const payments = allPayments
      .filter((p) => p.patient_id === patient.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const totalPaid = roundMoney(payments.reduce((sum, p) => sum + p.paid_amount, 0));
    const totalDue = roundMoney(payments.reduce((sum, p) => sum + p.due_amount, 0));

    return jsonResponse({
      patient,
      visits,
      prescriptions: patientRx,
      payments,
      summary: {
        totalVisits: visits.length,
        totalPaid,
        totalDue,
      },
    });
  }

  if (patientIdMatch && method === 'PATCH') {
    const targetId = decodeURIComponent(patientIdMatch[1]);
    const name = String(body.name || '').trim();
    const age = Number(body.age);
    const gender = String(body.gender || '') as PatientRecord['gender'];
    const mobile = String(body.mobile || '').trim();
    const address = String(body.address || '').trim().slice(0, 250);
    const occupation = String(body.occupation || '').trim().slice(0, 120);
    const chief_complaint = String(body.chief_complaint || '').trim().slice(0, 500);

    if (name.length < 2 || name.length > 120 || !Number.isInteger(age) || age < 0 || age > 130 || !['male', 'female', 'other'].includes(gender) || mobile.length < 6 || mobile.length > 25) {
      return jsonResponse({ error: 'Invalid patient details.' }, 400);
    }

    const ref = doc(db, 'patients', targetId);
    let snap;
    try {
      snap = await getDoc(ref);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `patients/${targetId}`);
    }
    if (!snap.exists() || snap.data().deleted_at !== null) {
      return jsonResponse({ error: 'Patient not found.' }, 404);
    }

    try {
      await updateDoc(ref, {
        name,
        age,
        gender,
        mobile,
        address,
        occupation,
        chief_complaint,
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `patients/${targetId}`);
    }

    await writeAuditLog({
      user,
      action: 'PATIENT_UPDATED',
      tableName: 'patients',
      recordId: targetId,
    });

    const d = snap.data();
    return jsonResponse({
      patient: {
        id: targetId,
        registration_no: String(d.registration_no),
        name,
        age,
        gender,
        mobile,
        address,
        occupation,
        chief_complaint,
        deleted_at: null,
        created_at: toIsoString(d.created_at),
        updated_at: new Date().toISOString(),
      },
    });
  }

  if (patientIdMatch && method === 'DELETE') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Only the Doctor can remove patient records.' }, 403);
    }
    const targetId = decodeURIComponent(patientIdMatch[1]);
    const ref = doc(db, 'patients', targetId);
    let snap;
    try {
      snap = await getDoc(ref);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `patients/${targetId}`);
    }
    if (!snap.exists() || snap.data().deleted_at !== null) {
      return jsonResponse({ error: 'Patient not found.' }, 404);
    }

    try {
      await updateDoc(ref, {
        deleted_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `patients/${targetId}`);
    }

    await writeAuditLog({
      user,
      action: 'PATIENT_SOFT_DELETED',
      tableName: 'patients',
      recordId: targetId,
    });

    return jsonResponse({ ok: true });
  }

  // --------------------------------------------------------------------------
  // Visits & Queue Endpoints
  // --------------------------------------------------------------------------
  if (pathname === '/api/visits' && method === 'POST') {
    const patientId = String(body.patientId || '').trim();
    const visitType = body.visitType === 'new' ? 'new' : 'follow_up';
    const notes = String(body.notes || '').trim().slice(0, 500);
    if (!patientId) {
      return jsonResponse({ error: 'Valid patient ID is required.' }, 400);
    }

    let patSnap;
    try {
      patSnap = await getDoc(doc(db, 'patients', patientId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `patients/${patientId}`);
    }
    if (!patSnap.exists() || patSnap.data().deleted_at !== null) {
      return jsonResponse({ error: 'Patient not found.' }, 404);
    }

    const today = getClinicTodayDate();
    const visits = await listVisits();
    const tokenNumber =
      visits.filter((v) => v.visit_date === today).reduce((m, v) => Math.max(m, v.token_number), 0) + 1;

    const visitId = makeId();
    try {
      await setDoc(doc(db, 'visits', visitId), {
        patient_id: patientId,
        visit_date: today,
        visit_type: visitType,
        queue_status: 'waiting',
        token_number: tokenNumber,
        notes,
        clinicId: CLINIC_ID,
        created_by: user.id,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `visits/${visitId}`);
    }

    await writeAuditLog({
      user,
      action: 'VISIT_CREATED',
      tableName: 'visits',
      recordId: visitId,
    });

    return jsonResponse(
      {
        visit: {
          id: visitId,
          patient_id: patientId,
          visit_date: today,
          visit_type: visitType,
          queue_status: 'waiting',
          token_number: tokenNumber,
          notes,
          created_at: new Date().toISOString(),
        },
      },
      201
    );
  }

  const visitStatusMatch = pathname.match(/^\/api\/visits\/([^/]+)\/status$/);
  if (visitStatusMatch && method === 'PATCH') {
    const visitId = decodeURIComponent(visitStatusMatch[1]);
    const queueStatus = String(body.queueStatus || '');
    if (!['waiting', 'in_progress', 'done'].includes(queueStatus)) {
      return jsonResponse({ error: 'Invalid queue status.' }, 400);
    }

    const visitRef = doc(db, 'visits', visitId);
    let visitSnap;
    try {
      visitSnap = await getDoc(visitRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `visits/${visitId}`);
    }
    if (!visitSnap.exists()) {
      return jsonResponse({ error: 'Visit not found.' }, 404);
    }

    try {
      await updateDoc(visitRef, {
        queue_status: queueStatus,
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `visits/${visitId}`);
    }

    await writeAuditLog({
      user,
      action: 'QUEUE_STATUS_UPDATED',
      tableName: 'visits',
      recordId: visitId,
    });

    const d = visitSnap.data();
    return jsonResponse({
      visit: {
        id: visitId,
        patient_id: String(d.patient_id),
        visit_date: String(d.visit_date),
        visit_type: d.visit_type,
        queue_status: queueStatus,
        token_number: Number(d.token_number),
        notes: String(d.notes || ''),
        created_at: toIsoString(d.created_at),
      },
    });
  }

  // --------------------------------------------------------------------------
  // Clinical Visit, Case History, Remedies & Prescriptions
  // --------------------------------------------------------------------------
  if (pathname === '/api/remedies' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const remedies = await listRemedies();
    if (!q) {
      return jsonResponse({ remedies: remedies.slice(0, 50) });
    }
    const filtered = remedies
      .filter((r) => r.name.toLowerCase().includes(q) || r.common_name.toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 20);
    return jsonResponse({ remedies: filtered });
  }

  if (pathname === '/api/prescriptions' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const [prescriptions, patients, visits, payments] = await Promise.all([
      listPrescriptions(),
      listPatients(),
      listVisits(),
      listPayments(),
    ]);
    const patientMap = new Map(patients.filter((p) => !p.deleted_at).map((p) => [p.id, p]));
    const visitMap = new Map(visits.map((v) => [v.id, v]));

    const latestPaymentByVisit = new Map<string, (typeof payments)[number]>();
    for (const pay of [...payments].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
      if (pay.visit_id && !latestPaymentByVisit.has(pay.visit_id)) {
        latestPaymentByVisit.set(pay.visit_id, pay);
      }
    }

    const enriched: PrescriptionListItem[] = [];
    for (const pr of prescriptions) {
      const p = patientMap.get(pr.patient_id);
      const v = visitMap.get(pr.visit_id);
      if (!p || !v) continue;

      if (q) {
        const match =
          pr.prescription_no.toLowerCase().includes(q) ||
          p.registration_no.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          pr.diagnosis.toLowerCase().includes(q);
        if (!match) continue;
      }

      const pay = latestPaymentByVisit.get(pr.visit_id);
      enriched.push({
        ...pr,
        registration_no: p.registration_no,
        patient_name: p.name,
        patient_age: p.age,
        patient_gender: p.gender,
        patient_mobile: p.mobile,
        visit_date: v.visit_date,
        payment_id: pay?.id ?? null,
        receipt_no: pay?.receipt_no ?? null,
        total_amount: pay?.total_amount ?? null,
        paid_amount: pay?.paid_amount ?? null,
        due_amount: pay?.due_amount ?? null,
        payment_method: pay?.payment_method ?? null,
      });
    }

    enriched.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return jsonResponse({ prescriptions: enriched.slice(0, 100) });
  }

  const clinicalMatch = pathname.match(/^\/api\/visits\/([^/]+)\/clinical$/);
  if (clinicalMatch && method === 'GET') {
    const visitId = decodeURIComponent(clinicalMatch[1]);
    let visitSnap;
    try {
      visitSnap = await getDoc(doc(db, 'visits', visitId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `visits/${visitId}`);
    }
    if (!visitSnap.exists()) {
      return jsonResponse({ error: 'Visit not found.' }, 404);
    }

    const vd = visitSnap.data();
    const visit: VisitRecord = {
      id: visitSnap.id,
      patient_id: String(vd.patient_id),
      visit_date: String(vd.visit_date),
      visit_type: vd.visit_type,
      queue_status: vd.queue_status,
      token_number: Number(vd.token_number),
      notes: String(vd.notes || ''),
      created_at: toIsoString(vd.created_at),
    };

    let patSnap;
    try {
      patSnap = await getDoc(doc(db, 'patients', visit.patient_id));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `patients/${visit.patient_id}`);
    }
    if (!patSnap.exists() || patSnap.data().deleted_at !== null) {
      return jsonResponse({ error: 'Patient not found.' }, 404);
    }

    const pd = patSnap.data();
    const patient: PatientRecord = {
      id: patSnap.id,
      registration_no: String(pd.registration_no),
      name: String(pd.name),
      age: Number(pd.age),
      gender: pd.gender,
      mobile: String(pd.mobile),
      address: String(pd.address || ''),
      occupation: String(pd.occupation || ''),
      chief_complaint: String(pd.chief_complaint || ''),
      deleted_at: null,
      created_at: toIsoString(pd.created_at),
      updated_at: toIsoString(pd.updated_at),
    };

    const [chSnap, allRx, allPayments, chamber] = await Promise.all([
      getDoc(doc(db, 'case_histories', visit.id)).catch((error) =>
        handleFirestoreError(error, OperationType.GET, `case_histories/${visit.id}`)
      ),
      listPrescriptions(),
      listPayments(),
      fetchChamberSettings(),
    ]);

    let caseHistory: CaseHistoryRecord | null = null;
    if (chSnap.exists()) {
      const chd = chSnap.data();
      caseHistory = {
        id: chSnap.id,
        visit_id: String(chd.visit_id),
        patient_id: String(chd.patient_id),
        chief_complaints: String(chd.chief_complaints || ''),
        present_illness: String(chd.present_illness || ''),
        mental_symptoms: String(chd.mental_symptoms || ''),
        appetite: String(chd.appetite || ''),
        thirst: String(chd.thirst || ''),
        sweat: String(chd.sweat || ''),
        sleep: String(chd.sleep || ''),
        thermal_reaction: String(chd.thermal_reaction || ''),
        bowel_bladder: String(chd.bowel_bladder || ''),
        past_history: String(chd.past_history || ''),
        family_history: String(chd.family_history || ''),
        diagnosis: String(chd.diagnosis || ''),
        updated_at: toIsoString(chd.updated_at),
      };
    }

    const prescription = allRx.find((r) => r.visit_id === visit.id) ?? null;
    const visitPay =
      allPayments
        .filter((p) => p.visit_id === visit.id)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;

    const payment: PaymentListItem | null = visitPay
      ? {
          ...visitPay,
          registration_no: patient.registration_no,
          patient_name: patient.name,
          patient_mobile: patient.mobile,
          patient_age: patient.age,
          patient_gender: patient.gender,
        }
      : null;

    return jsonResponse({ visit, patient, caseHistory, prescription, payment, chamber });
  }

  const caseHistoryMatch = pathname.match(/^\/api\/visits\/([^/]+)\/case-history$/);
  if (caseHistoryMatch && method === 'PUT') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Only the Doctor can save clinical case histories.' }, 403);
    }
    const visitId = decodeURIComponent(caseHistoryMatch[1]);
    let visitSnap;
    try {
      visitSnap = await getDoc(doc(db, 'visits', visitId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `visits/${visitId}`);
    }
    if (!visitSnap.exists()) {
      return jsonResponse({ error: 'Visit not found.' }, 404);
    }
    const patientId = String(visitSnap.data().patient_id);

    const fields = {
      chief_complaints: String(body.chief_complaints || '').trim().slice(0, 2000),
      present_illness: String(body.present_illness || '').trim().slice(0, 2000),
      mental_symptoms: String(body.mental_symptoms || '').trim().slice(0, 2000),
      appetite: String(body.appetite || '').trim().slice(0, 500),
      thirst: String(body.thirst || '').trim().slice(0, 500),
      sweat: String(body.sweat || '').trim().slice(0, 500),
      sleep: String(body.sleep || '').trim().slice(0, 500),
      thermal_reaction: String(body.thermal_reaction || '').trim().slice(0, 300),
      bowel_bladder: String(body.bowel_bladder || '').trim().slice(0, 500),
      past_history: String(body.past_history || '').trim().slice(0, 2000),
      family_history: String(body.family_history || '').trim().slice(0, 2000),
      diagnosis: String(body.diagnosis || '').trim().slice(0, 500),
    };

    const chRef = doc(db, 'case_histories', visitId);
    let existingCh;
    try {
      existingCh = await getDoc(chRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `case_histories/${visitId}`);
    }

    try {
      if (existingCh.exists()) {
        await updateDoc(chRef, {
          ...fields,
          updated_at: serverTimestamp(),
        });
      } else {
        await setDoc(chRef, {
          visit_id: visitId,
          patient_id: patientId,
          ...fields,
          clinicId: CLINIC_ID,
          created_by: user.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(
        error,
        existingCh.exists() ? OperationType.UPDATE : OperationType.CREATE,
        `case_histories/${visitId}`
      );
    }

    await writeAuditLog({
      user,
      action: existingCh.exists() ? 'CASE_HISTORY_UPDATED' : 'CASE_HISTORY_CREATED',
      tableName: 'case_histories',
      recordId: visitId,
    });

    return jsonResponse({
      caseHistory: {
        id: visitId,
        visit_id: visitId,
        patient_id: patientId,
        ...fields,
        updated_at: new Date().toISOString(),
      },
    });
  }

  const rxSaveMatch = pathname.match(/^\/api\/visits\/([^/]+)\/prescription$/);
  if (rxSaveMatch && method === 'POST') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Only the Doctor can issue prescriptions.' }, 403);
    }
    const visitId = decodeURIComponent(rxSaveMatch[1]);
    let visitSnap;
    try {
      visitSnap = await getDoc(doc(db, 'visits', visitId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `visits/${visitId}`);
    }
    if (!visitSnap.exists()) {
      return jsonResponse({ error: 'Visit not found.' }, 404);
    }
    const patientId = String(visitSnap.data().patient_id);

    const diagnosis = String(body.diagnosis || '').trim().slice(0, 500);
    const advice = String(body.advice || '').trim().slice(0, 2000);
    const rawFollowUp = typeof body.next_follow_up_date === 'string' ? body.next_follow_up_date.trim() : '';
    if (rawFollowUp && !/^\d{4}-\d{2}-\d{2}$/.test(rawFollowUp)) {
      return jsonResponse({ error: 'Follow-up date must be YYYY-MM-DD.' }, 400);
    }
    const nextFollowUpDate = rawFollowUp || null;
    const markDone = body.markDone !== false;
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 20) {
      return jsonResponse({ error: 'Add between 1 and 20 remedies.' }, 400);
    }

    const storedItems = rawItems.map((rawItem: Record<string, unknown>, idx: number) => ({
      id: makeId(),
      remedy_name: String(rawItem.remedy_name || '').trim().slice(0, 150),
      potency: String(rawItem.potency || '').trim().slice(0, 50),
      dose: String(rawItem.dose || '').trim().slice(0, 150),
      instructions: String(rawItem.instructions || '').trim().slice(0, 300),
      duration: String(rawItem.duration || '').trim().slice(0, 100),
      sort_order: idx + 1,
    }));

    if (storedItems.some((it) => !it.remedy_name || !it.potency)) {
      return jsonResponse({ error: 'Each prescription item requires a remedy name and potency.' }, 400);
    }

    const allRx = await listPrescriptions();
    const existingRx = allRx.find((r) => r.visit_id === visitId);
    let prescriptionId = existingRx?.id || makeId();
    let prescriptionNo = existingRx?.prescription_no || '';

    if (existingRx) {
      try {
        await updateDoc(doc(db, 'prescriptions', prescriptionId), {
          diagnosis,
          advice,
          next_follow_up_date: nextFollowUpDate,
          items: storedItems,
          updated_at: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `prescriptions/${prescriptionId}`);
      }
    } else {
      prescriptionNo = await nextSequentialNumber('prescriptions_seq', 'RX');
      try {
        await setDoc(doc(db, 'prescriptions', prescriptionId), {
          prescription_no: prescriptionNo,
          visit_id: visitId,
          patient_id: patientId,
          diagnosis,
          advice,
          next_follow_up_date: nextFollowUpDate,
          items: storedItems,
          clinicId: CLINIC_ID,
          created_by: user.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `prescriptions/${prescriptionId}`);
      }
    }

    if (markDone) {
      try {
        await updateDoc(doc(db, 'visits', visitId), {
          queue_status: 'done',
          updated_at: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `visits/${visitId}`);
      }
    }

    await writeAuditLog({
      user,
      action: existingRx ? 'PRESCRIPTION_UPDATED' : 'PRESCRIPTION_CREATED',
      tableName: 'prescriptions',
      recordId: prescriptionId,
    });

    const responseItems: PrescriptionItemRecord[] = storedItems.map((it) => ({
      ...it,
      prescription_id: prescriptionId,
    }));

    return jsonResponse(
      {
        prescription: {
          id: prescriptionId,
          prescription_no: prescriptionNo,
          visit_id: visitId,
          patient_id: patientId,
          diagnosis,
          advice,
          next_follow_up_date: nextFollowUpDate,
          created_at: existingRx?.created_at || new Date().toISOString(),
          items: responseItems,
        },
      },
      201
    );
  }

  const rxGetMatch = pathname.match(/^\/api\/prescriptions\/([^/]+)$/);
  if (rxGetMatch && method === 'GET') {
    const rxId = decodeURIComponent(rxGetMatch[1]);
    let rxSnap;
    try {
      rxSnap = await getDoc(doc(db, 'prescriptions', rxId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `prescriptions/${rxId}`);
    }
    if (!rxSnap.exists()) {
      return jsonResponse({ error: 'Prescription not found.' }, 404);
    }

    const rxd = rxSnap.data();
    const rawItems = Array.isArray(rxd.items) ? rxd.items : [];
    const items: PrescriptionItemRecord[] = rawItems.map((it: Record<string, unknown>, idx: number) => ({
      id: String(it.id || `${rxSnap.id}-${idx}`),
      prescription_id: rxSnap.id,
      remedy_name: String(it.remedy_name || ''),
      potency: String(it.potency || ''),
      dose: String(it.dose || ''),
      instructions: String(it.instructions || ''),
      duration: String(it.duration || ''),
      sort_order: Number(it.sort_order ?? idx + 1),
    }));

    const prescription: PrescriptionRecord = {
      id: rxSnap.id,
      prescription_no: String(rxd.prescription_no),
      visit_id: String(rxd.visit_id),
      patient_id: String(rxd.patient_id),
      diagnosis: String(rxd.diagnosis || ''),
      advice: String(rxd.advice || ''),
      next_follow_up_date: rxd.next_follow_up_date ? String(rxd.next_follow_up_date) : null,
      created_at: toIsoString(rxd.created_at),
      items,
    };

    const [patSnap, visitSnap, chSnap, chamber] = await Promise.all([
      getDoc(doc(db, 'patients', prescription.patient_id)).catch((error) =>
        handleFirestoreError(error, OperationType.GET, `patients/${prescription.patient_id}`)
      ),
      getDoc(doc(db, 'visits', prescription.visit_id)).catch((error) =>
        handleFirestoreError(error, OperationType.GET, `visits/${prescription.visit_id}`)
      ),
      getDoc(doc(db, 'case_histories', prescription.visit_id)).catch((error) =>
        handleFirestoreError(error, OperationType.GET, `case_histories/${prescription.visit_id}`)
      ),
      fetchChamberSettings(),
    ]);

    if (!patSnap.exists() || patSnap.data().deleted_at !== null) {
      return jsonResponse({ error: 'Prescription not found.' }, 404);
    }
    const pd = patSnap.data();
    const patient: PatientRecord = {
      id: patSnap.id,
      registration_no: String(pd.registration_no),
      name: String(pd.name),
      age: Number(pd.age),
      gender: pd.gender,
      mobile: String(pd.mobile),
      address: String(pd.address || ''),
      occupation: String(pd.occupation || ''),
      chief_complaint: String(pd.chief_complaint || ''),
      deleted_at: null,
      created_at: toIsoString(pd.created_at),
      updated_at: toIsoString(pd.updated_at),
    };

    const visit = visitSnap.exists()
      ? {
          id: visitSnap.id,
          patient_id: String(visitSnap.data().patient_id),
          visit_date: String(visitSnap.data().visit_date),
          visit_type: visitSnap.data().visit_type,
          queue_status: visitSnap.data().queue_status,
          token_number: Number(visitSnap.data().token_number),
          notes: String(visitSnap.data().notes || ''),
          created_at: toIsoString(visitSnap.data().created_at),
        }
      : null;

    const caseHistory = chSnap.exists() ? { id: chSnap.id, ...chSnap.data() } : null;
    return jsonResponse({ prescription, patient, visit, caseHistory, chamber });
  }

  // --------------------------------------------------------------------------
  // Payments & Dues Endpoints
  // --------------------------------------------------------------------------
  if (pathname === '/api/payments' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const today = getClinicTodayDate();
    const [allPayments, allPatients, chamber] = await Promise.all([
      listPayments(),
      listPatients(),
      fetchChamberSettings(),
    ]);

    const patientMap = new Map(allPatients.filter((p) => !p.deleted_at).map((p) => [p.id, p]));
    const activePayments = allPayments
      .filter((pay) => patientMap.has(pay.patient_id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const enriched: PaymentListItem[] = activePayments
      .map((pay) => {
        const p = patientMap.get(pay.patient_id)!;
        return {
          ...pay,
          registration_no: p.registration_no,
          patient_name: p.name,
          patient_mobile: p.mobile,
          patient_age: p.age,
          patient_gender: p.gender,
        };
      })
      .filter((pay) => {
        if (!q) return true;
        return (
          pay.receipt_no.toLowerCase().includes(q) ||
          pay.registration_no.toLowerCase().includes(q) ||
          pay.patient_name.toLowerCase().includes(q) ||
          pay.patient_mobile.toLowerCase().includes(q)
        );
      })
      .slice(0, 150);

    const dueMap = new Map<
      string,
      { total_due: number; last_payment_at: string; latest_due_payment_id: string }
    >();
    let todayIncome = 0;
    let totalCollected = 0;
    let totalOutstandingDue = 0;

    for (const pay of activePayments) {
      totalCollected = roundMoney(totalCollected + pay.paid_amount);
      totalOutstandingDue = roundMoney(totalOutstandingDue + pay.due_amount);
      if (getDhakaDateFromIso(pay.created_at) === today) {
        todayIncome = roundMoney(todayIncome + pay.paid_amount);
      }
      if (pay.due_amount > 0) {
        const prev = dueMap.get(pay.patient_id);
        if (!prev) {
          dueMap.set(pay.patient_id, {
            total_due: pay.due_amount,
            last_payment_at: pay.created_at,
            latest_due_payment_id: pay.id,
          });
        } else {
          prev.total_due = roundMoney(prev.total_due + pay.due_amount);
          if (pay.created_at > prev.last_payment_at) {
            prev.last_payment_at = pay.created_at;
            prev.latest_due_payment_id = pay.id;
          }
        }
      }
    }

    const duesList = Array.from(dueMap.entries())
      .map(([patientId, info]) => {
        const p = patientMap.get(patientId)!;
        return {
          patient_id: patientId,
          registration_no: p.registration_no,
          patient_name: p.name,
          patient_mobile: p.mobile,
          total_due: info.total_due,
          last_payment_at: info.last_payment_at,
          latest_due_payment_id: info.latest_due_payment_id,
        };
      })
      .filter((d) => d.total_due > 0)
      .sort((a, b) => b.total_due - a.total_due);

    return jsonResponse({
      payments: enriched,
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
  }

  if (pathname === '/api/payments' && method === 'POST') {
    const patientId = String(body.patientId || '').trim();
    const visitId = body.visitId ? String(body.visitId).trim() : null;
    const visitFee = Number(body.visit_fee);
    const medicineCharge = Number(body.medicine_charge);
    const discount = Number(body.discount);
    const rawPaid = Number(body.paid_amount);
    const paymentMethod = String(body.payment_method || '') as PaymentMethod;
    const notes = String(body.notes || '').trim().slice(0, 500);

    if (
      !patientId ||
      !Number.isFinite(visitFee) ||
      visitFee < 0 ||
      visitFee > 100000 ||
      !Number.isFinite(medicineCharge) ||
      medicineCharge < 0 ||
      medicineCharge > 100000 ||
      !Number.isFinite(discount) ||
      discount < 0 ||
      discount > 100000 ||
      !Number.isFinite(rawPaid) ||
      rawPaid < 0 ||
      rawPaid > 200000 ||
      !['cash', 'bkash', 'nagad'].includes(paymentMethod)
    ) {
      return jsonResponse({ error: 'Invalid payment payload.' }, 400);
    }

    let patSnap;
    try {
      patSnap = await getDoc(doc(db, 'patients', patientId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `patients/${patientId}`);
    }
    if (!patSnap.exists() || patSnap.data().deleted_at !== null) {
      return jsonResponse({ error: 'Patient not found.' }, 404);
    }

    if (visitId) {
      const visitSnap = await getDoc(doc(db, 'visits', visitId)).catch((error) =>
        handleFirestoreError(error, OperationType.GET, `visits/${visitId}`)
      );
      if (!visitSnap.exists() || visitSnap.data().patient_id !== patientId) {
        return jsonResponse({ error: 'Selected visit does not belong to this patient.' }, 400);
      }
    }

    const totalAmount = roundMoney(Math.max(0, visitFee + medicineCharge - discount));
    const clampedPaid = roundMoney(Math.min(rawPaid, totalAmount));
    const dueAmount = roundMoney(Math.max(0, totalAmount - clampedPaid));
    const receiptNo = await nextSequentialNumber('payments_seq', 'MR');
    const paymentId = makeId();

    try {
      await setDoc(doc(db, 'payments', paymentId), {
        receipt_no: receiptNo,
        visit_id: visitId,
        patient_id: patientId,
        visit_fee: visitFee,
        medicine_charge: medicineCharge,
        discount,
        total_amount: totalAmount,
        paid_amount: clampedPaid,
        due_amount: dueAmount,
        payment_method: paymentMethod,
        notes,
        clinicId: CLINIC_ID,
        received_by: user.id,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `payments/${paymentId}`);
    }

    await writeAuditLog({
      user,
      action: 'PAYMENT_RECORDED',
      tableName: 'payments',
      recordId: paymentId,
    });

    const pd = patSnap.data();
    return jsonResponse(
      {
        payment: {
          id: paymentId,
          receipt_no: receiptNo,
          visit_id: visitId,
          patient_id: patientId,
          visit_fee: visitFee,
          medicine_charge: medicineCharge,
          discount,
          total_amount: totalAmount,
          paid_amount: clampedPaid,
          due_amount: dueAmount,
          payment_method: paymentMethod,
          notes,
          created_at: new Date().toISOString(),
          registration_no: String(pd.registration_no),
          patient_name: String(pd.name),
          patient_mobile: String(pd.mobile),
          patient_age: Number(pd.age),
          patient_gender: pd.gender,
        },
      },
      201
    );
  }

  const collectDueMatch = pathname.match(/^\/api\/payments\/([^/]+)\/collect-due$/);
  if (collectDueMatch && method === 'POST') {
    const paymentId = decodeURIComponent(collectDueMatch[1]);
    const amountPaid = Number(body.amountPaid);
    const paymentMethod = String(body.payment_method || '') as PaymentMethod;
    const notes = String(body.notes || '').trim().slice(0, 500);
    const applyToAll = Boolean(body.applyToAllPatientDues);

    if (
      !Number.isFinite(amountPaid) ||
      amountPaid <= 0 ||
      amountPaid > 200000 ||
      !['cash', 'bkash', 'nagad'].includes(paymentMethod)
    ) {
      return jsonResponse({ error: 'Invalid due collection payload.' }, 400);
    }

    let targetSnap;
    try {
      targetSnap = await getDoc(doc(db, 'payments', paymentId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `payments/${paymentId}`);
    }
    if (!targetSnap.exists()) {
      return jsonResponse({ error: 'Payment record not found.' }, 404);
    }

    const td = targetSnap.data();
    if (Number(td.due_amount || 0) <= 0) {
      return jsonResponse({ error: 'This receipt has no remaining due.' }, 400);
    }

    const allPayments = await listPayments();
    const targetRows = applyToAll
      ? allPayments
          .filter((p) => p.patient_id === td.patient_id && p.due_amount > 0)
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
      : [
          {
            id: targetSnap.id,
            receipt_no: String(td.receipt_no),
            visit_id: td.visit_id ? String(td.visit_id) : null,
            patient_id: String(td.patient_id),
            visit_fee: Number(td.visit_fee),
            medicine_charge: Number(td.medicine_charge),
            discount: Number(td.discount),
            total_amount: Number(td.total_amount),
            paid_amount: Number(td.paid_amount),
            due_amount: Number(td.due_amount),
            payment_method: (td.payment_method as PaymentMethod) || 'cash',
            notes: String(td.notes || ''),
            received_by: String(td.received_by || ''),
            created_at: toIsoString(td.created_at),
            updated_at: toIsoString(td.updated_at),
          },
        ];

    const noteSuffix = notes ? ` | Due collected (${paymentMethod}): ${notes}` : ` | Due collected (${paymentMethod})`;
    let remainingToApply = amountPaid;
    let lastUpdatedRow = targetRows[0];

    for (const row of targetRows) {
      if (remainingToApply <= 0) break;
      const applied = roundMoney(Math.min(remainingToApply, row.due_amount));
      if (applied <= 0) continue;

      const newPaid = roundMoney(row.paid_amount + applied);
      const newDue = roundMoney(Math.max(0, row.due_amount - applied));
      const updatedNotes = `${row.notes || ''}${noteSuffix}`.replace(/^\s*\|\s*/, '').trim().slice(0, 500);

      try {
        await updateDoc(doc(db, 'payments', row.id), {
          paid_amount: newPaid,
          due_amount: newDue,
          payment_method: paymentMethod,
          notes: updatedNotes,
          updated_at: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `payments/${row.id}`);
      }

      lastUpdatedRow = {
        ...row,
        paid_amount: newPaid,
        due_amount: newDue,
        payment_method: paymentMethod,
        notes: updatedNotes,
      };
      remainingToApply = roundMoney(remainingToApply - applied);

      await writeAuditLog({
        user,
        action: 'DUE_COLLECTED',
        tableName: 'payments',
        recordId: row.id,
      });
    }

    const patSnap = await getDoc(doc(db, 'patients', lastUpdatedRow.patient_id)).catch((error) =>
      handleFirestoreError(error, OperationType.GET, `patients/${lastUpdatedRow.patient_id}`)
    );
    const pd = patSnap.data() || {};

    return jsonResponse({
      payment: {
        ...lastUpdatedRow,
        registration_no: String(pd.registration_no || ''),
        patient_name: String(pd.name || ''),
        patient_mobile: String(pd.mobile || ''),
        patient_age: Number(pd.age ?? 0),
        patient_gender: pd.gender || 'male',
      },
    });
  }

  const paymentGetMatch = pathname.match(/^\/api\/payments\/([^/]+)$/);
  if (paymentGetMatch && method === 'GET') {
    const paymentId = decodeURIComponent(paymentGetMatch[1]);
    let paySnap;
    try {
      paySnap = await getDoc(doc(db, 'payments', paymentId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `payments/${paymentId}`);
    }
    if (!paySnap.exists()) {
      return jsonResponse({ error: 'Receipt not found.' }, 404);
    }

    const pdRaw = paySnap.data();
    const [patSnap, chamber] = await Promise.all([
      getDoc(doc(db, 'patients', String(pdRaw.patient_id))).catch((error) =>
        handleFirestoreError(error, OperationType.GET, `patients/${String(pdRaw.patient_id)}`)
      ),
      fetchChamberSettings(),
    ]);

    if (!patSnap.exists() || patSnap.data().deleted_at !== null) {
      return jsonResponse({ error: 'Receipt not found.' }, 404);
    }
    const pd = patSnap.data();

    return jsonResponse({
      payment: {
        id: paySnap.id,
        receipt_no: String(pdRaw.receipt_no),
        visit_id: pdRaw.visit_id ? String(pdRaw.visit_id) : null,
        patient_id: String(pdRaw.patient_id),
        visit_fee: Number(pdRaw.visit_fee),
        medicine_charge: Number(pdRaw.medicine_charge),
        discount: Number(pdRaw.discount),
        total_amount: Number(pdRaw.total_amount),
        paid_amount: Number(pdRaw.paid_amount),
        due_amount: Number(pdRaw.due_amount),
        payment_method: pdRaw.payment_method,
        notes: String(pdRaw.notes || ''),
        created_at: toIsoString(pdRaw.created_at),
        registration_no: String(pd.registration_no),
        patient_name: String(pd.name),
        patient_mobile: String(pd.mobile),
        patient_age: Number(pd.age),
        patient_gender: pd.gender,
      },
      chamber,
    });
  }

  const visitPayMatch = pathname.match(/^\/api\/visits\/([^/]+)\/payment$/);
  if (visitPayMatch && method === 'PUT') {
    const visitId = decodeURIComponent(visitPayMatch[1]);
    const visitFee = Number(body.visit_fee);
    const medicineCharge = Number(body.medicine_charge);
    const discount = Number(body.discount);
    const rawPaid = Number(body.paid_amount);
    const paymentMethod = String(body.payment_method || '') as PaymentMethod;
    const notes = String(body.notes || '').trim().slice(0, 500);

    if (
      !Number.isFinite(visitFee) ||
      visitFee < 0 ||
      visitFee > 100000 ||
      !Number.isFinite(medicineCharge) ||
      medicineCharge < 0 ||
      medicineCharge > 100000 ||
      !Number.isFinite(discount) ||
      discount < 0 ||
      discount > 100000 ||
      !Number.isFinite(rawPaid) ||
      rawPaid < 0 ||
      rawPaid > 200000 ||
      !['cash', 'bkash', 'nagad'].includes(paymentMethod)
    ) {
      return jsonResponse({ error: 'Invalid payment payload.' }, 400);
    }

    let visitSnap;
    try {
      visitSnap = await getDoc(doc(db, 'visits', visitId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `visits/${visitId}`);
    }
    if (!visitSnap.exists()) {
      return jsonResponse({ error: 'Visit not found.' }, 404);
    }
    const patientId = String(visitSnap.data().patient_id);

    const patSnap = await getDoc(doc(db, 'patients', patientId)).catch((error) =>
      handleFirestoreError(error, OperationType.GET, `patients/${patientId}`)
    );
    if (!patSnap.exists() || patSnap.data().deleted_at !== null) {
      return jsonResponse({ error: 'Patient not found.' }, 404);
    }

    const totalAmount = roundMoney(Math.max(0, visitFee + medicineCharge - discount));
    const clampedPaid = roundMoney(Math.min(rawPaid, totalAmount));
    const dueAmount = roundMoney(Math.max(0, totalAmount - clampedPaid));

    const allPayments = await listPayments();
    const existing = allPayments
      .filter((p) => p.visit_id === visitId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

    let paymentId = existing?.id || makeId();
    let receiptNo = existing?.receipt_no || '';
    let createdAt = existing?.created_at || new Date().toISOString();

    if (existing) {
      try {
        await updateDoc(doc(db, 'payments', paymentId), {
          visit_fee: visitFee,
          medicine_charge: medicineCharge,
          discount,
          total_amount: totalAmount,
          paid_amount: clampedPaid,
          due_amount: dueAmount,
          payment_method: paymentMethod,
          notes,
          updated_at: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `payments/${paymentId}`);
      }
      await writeAuditLog({
        user,
        action: 'PAYMENT_UPDATED',
        tableName: 'payments',
        recordId: paymentId,
      });
    } else {
      receiptNo = await nextSequentialNumber('payments_seq', 'MR');
      try {
        await setDoc(doc(db, 'payments', paymentId), {
          receipt_no: receiptNo,
          visit_id: visitId,
          patient_id: patientId,
          visit_fee: visitFee,
          medicine_charge: medicineCharge,
          discount,
          total_amount: totalAmount,
          paid_amount: clampedPaid,
          due_amount: dueAmount,
          payment_method: paymentMethod,
          notes,
          clinicId: CLINIC_ID,
          received_by: user.id,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `payments/${paymentId}`);
      }
      await writeAuditLog({
        user,
        action: 'PAYMENT_RECORDED',
        tableName: 'payments',
        recordId: paymentId,
      });
    }

    const pd = patSnap.data();
    return jsonResponse({
      payment: {
        id: paymentId,
        receipt_no: receiptNo,
        visit_id: visitId,
        patient_id: patientId,
        visit_fee: visitFee,
        medicine_charge: medicineCharge,
        discount,
        total_amount: totalAmount,
        paid_amount: clampedPaid,
        due_amount: dueAmount,
        payment_method: paymentMethod,
        notes,
        created_at: createdAt,
        registration_no: String(pd.registration_no),
        patient_name: String(pd.name),
        patient_mobile: String(pd.mobile),
        patient_age: Number(pd.age),
        patient_gender: pd.gender,
      },
    });
  }

  // --------------------------------------------------------------------------
  // Reports & Settings (Doctor only)
  // --------------------------------------------------------------------------
  if (pathname === '/api/reports/overview' && method === 'GET') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Reports are restricted to the Doctor account.' }, 403);
    }
    const rawRange = url.searchParams.get('range');
    const range: ReportRange = rawRange === 'monthly' || rawRange === 'yearly' ? rawRange : 'daily';

    const [patients, visits, prescriptions, payments] = await Promise.all([
      listPatients(),
      listVisits(),
      listPrescriptions(),
      listPayments(),
    ]);

    return jsonResponse(buildReportsData(range, patients, visits, prescriptions, payments));
  }

  if (pathname === '/api/reports/export.csv' && method === 'GET') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Reports are restricted to the Doctor account.' }, 403);
    }
    const rawRange = url.searchParams.get('range');
    const range: ReportRange = rawRange === 'monthly' || rawRange === 'yearly' ? rawRange : 'daily';
    const today = getClinicTodayDate();

    const [patients, visits, prescriptions, payments] = await Promise.all([
      listPatients(),
      listVisits(),
      listPrescriptions(),
      listPayments(),
    ]);
    const report = buildReportsData(range, patients, visits, prescriptions, payments);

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

    await writeAuditLog({
      user,
      action: 'REPORT_CSV_EXPORTED',
      tableName: 'reports',
      recordId: range,
    });

    return new Response(lines.join('\r\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="chamber-report-${range}-${today}.csv"`,
      },
    });
  }

  if (pathname === '/api/settings' && method === 'GET') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Settings are restricted to the Doctor account.' }, 403);
    }
    const [settings, auditSnap] = await Promise.all([
      fetchChamberSettings(),
      getDocs(query(collection(db, 'audit_logs'), where('clinicId', '==', CLINIC_ID), limit(100))).catch((error) =>
        handleFirestoreError(error, OperationType.LIST, 'audit_logs')
      ),
    ]);

    const auditLogs: AuditLogEntry[] = auditSnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          actor_email: String(d.actor_email || ''),
          actor_role: String(d.actor_role || ''),
          action: String(d.action || ''),
          table_name: String(d.table_name || ''),
          record_id: String(d.record_id || ''),
          created_at: toIsoString(d.created_at),
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 15);

    return jsonResponse({ settings, auditLogs });
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Settings are restricted to the Doctor account.' }, 403);
    }

    const payload = {
      chamber_name: String(body.chamber_name || '').trim(),
      chamber_name_bn: String(body.chamber_name_bn || '').trim().slice(0, 150),
      doctor_name: String(body.doctor_name || '').trim(),
      doctor_name_bn: String(body.doctor_name_bn || '').trim().slice(0, 150),
      qualifications: String(body.qualifications || '').trim().slice(0, 250),
      registration_body: String(body.registration_body || '').trim().slice(0, 250),
      chamber_address: String(body.chamber_address || '').trim().slice(0, 300),
      chamber_phone: String(body.chamber_phone || '').trim().slice(0, 60),
      logo_url: String(body.logo_url || '').trim(),
      default_visit_fee: Number(body.default_visit_fee),
      default_follow_up_fee: Number(body.default_follow_up_fee),
      default_medicine_charge: Number(body.default_medicine_charge),
    };

    if (
      payload.chamber_name.length < 2 ||
      payload.chamber_name.length > 150 ||
      payload.doctor_name.length < 2 ||
      payload.doctor_name.length > 150 ||
      !isValidLogoUrl(payload.logo_url) ||
      payload.logo_url.length > 600000 ||
      !Number.isFinite(payload.default_visit_fee) ||
      payload.default_visit_fee < 0 ||
      payload.default_visit_fee > 100000 ||
      !Number.isFinite(payload.default_follow_up_fee) ||
      payload.default_follow_up_fee < 0 ||
      payload.default_follow_up_fee > 100000 ||
      !Number.isFinite(payload.default_medicine_charge) ||
      payload.default_medicine_charge < 0 ||
      payload.default_medicine_charge > 100000
    ) {
      return jsonResponse({ error: 'Invalid chamber settings.' }, 400);
    }

    const settingsRef = doc(db, 'settings', 'chamber');
    try {
      const snap = await getDoc(settingsRef);
      if (snap.exists()) {
        await updateDoc(settingsRef, {
          ...payload,
          updated_at: serverTimestamp(),
        });
      } else {
        await setDoc(settingsRef, {
          ...payload,
          clinicId: CLINIC_ID,
          updated_at: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'settings/chamber');
    }

    await writeAuditLog({
      user,
      action: 'SETTINGS_UPDATED',
      tableName: 'settings',
      recordId: 'chamber',
    });

    return jsonResponse({ settings: { id: 'chamber', ...payload } });
  }

  if (pathname === '/api/settings/backup' && method === 'GET') {
    if (user.role !== 'doctor') {
      return jsonResponse({ error: 'Backup is restricted to the Doctor account.' }, 403);
    }
    const today = getClinicTodayDate();

    const [settings, patients, visits, chSnap, remedies, prescriptions, payments, auditSnap] = await Promise.all([
      fetchChamberSettings(),
      listPatients(),
      listVisits(),
      getDocs(query(collection(db, 'case_histories'), where('clinicId', '==', CLINIC_ID), limit(1500))).catch((error) =>
        handleFirestoreError(error, OperationType.LIST, 'case_histories')
      ),
      listRemedies(),
      listPrescriptions(),
      listPayments(),
      getDocs(query(collection(db, 'audit_logs'), where('clinicId', '==', CLINIC_ID), limit(500))).catch((error) =>
        handleFirestoreError(error, OperationType.LIST, 'audit_logs')
      ),
    ]);

    const case_histories = chSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const audit_logs = auditSnap.docs.map((d) => ({
      id: d.id,
      ...d.data(),
      created_at: toIsoString(d.data().created_at),
    }));

    const backup = {
      exportedAt: new Date().toISOString(),
      exportedBy: user.email,
      settings: [settings],
      patients,
      visits,
      case_histories,
      remedies,
      prescriptions,
      payments,
      audit_logs,
    };

    await writeAuditLog({
      user,
      action: 'BACKUP_EXPORTED',
      tableName: 'settings',
      recordId: 'full-backup',
    });

    return new Response(JSON.stringify(backup, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="masud-homeo-backup-${today}.json"`,
      },
    });
  }

  return jsonResponse({ error: 'Endpoint not found.' }, 404);
}
