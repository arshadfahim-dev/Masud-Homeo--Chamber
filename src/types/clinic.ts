export type StaffRole = 'doctor' | 'receptionist';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: StaffRole;
}

export type NavRoute =
  | 'home'
  | 'patients'
  | 'queue'
  | 'prescriptions'
  | 'payments'
  | 'reports'
  | 'settings';

export type QueueStatus = 'waiting' | 'in_progress' | 'done';
export type VisitType = 'new' | 'follow_up';
export type Gender = 'male' | 'female' | 'other';

export interface ChamberInfo {
  chamber_name: string;
  chamber_name_bn: string;
  doctor_name: string;
  doctor_name_bn: string;
  qualifications: string;
  chamber_address?: string;
  chamber_phone?: string;
}

export interface ChamberSummary {
  role: StaffRole;
  chamber: ChamberInfo;
  counts: {
    patients: number;
    todayQueue: number;
    remedies: number;
  };
}

export interface StaffMember {
  id: string;
  email: string;
  full_name: string;
  role: StaffRole;
  is_active: number;
  email_verified?: number;
  created_at: string;
}

export interface PatientRecord {
  id: string;
  registration_no: string;
  name: string;
  age: number;
  gender: Gender;
  mobile: string;
  address: string;
  occupation: string;
  chief_complaint: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  visit_count?: number;
  last_visit_date?: string | null;
  total_due?: number;
}

export interface QueueItem {
  visit_id: string;
  patient_id: string;
  visit_date: string;
  visit_type: VisitType;
  queue_status: QueueStatus;
  token_number: number;
  notes: string;
  registration_no: string;
  name: string;
  age: number;
  gender: Gender;
  mobile: string;
  chief_complaint: string;
}

export interface FollowUpReminder {
  prescription_id: string;
  prescription_no: string;
  diagnosis: string;
  next_follow_up_date: string;
  patient_id: string;
  registration_no: string;
  name: string;
  mobile: string;
  already_queued_today: number;
}

export interface DashboardData {
  today: string;
  stats: {
    totalToday: number;
    newToday: number;
    followUpToday: number;
    todayIncome: number;
  };
  queue: QueueItem[];
  followUpReminders: FollowUpReminder[];
  chamber: ChamberInfo;
}

export interface VisitRecord {
  id: string;
  patient_id: string;
  visit_date: string;
  visit_type: VisitType;
  queue_status: QueueStatus;
  token_number: number;
  notes: string;
  created_at: string;
  has_case_history?: number;
  has_prescription?: number;
}

export interface PrescriptionItemRecord {
  id: string;
  prescription_id: string;
  remedy_name: string;
  potency: string;
  dose: string;
  instructions: string;
  duration: string;
  sort_order: number;
}

export interface PrescriptionRecord {
  id: string;
  prescription_no: string;
  visit_id: string;
  patient_id: string;
  diagnosis: string;
  advice: string;
  next_follow_up_date: string | null;
  created_at: string;
  items: PrescriptionItemRecord[];
}

export interface PaymentRecord {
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
  payment_method: 'cash' | 'bkash' | 'nagad';
  notes: string;
  created_at: string;
}

export interface PatientProfileData {
  patient: PatientRecord;
  visits: VisitRecord[];
  prescriptions: PrescriptionRecord[];
  payments: PaymentRecord[];
  summary: {
    totalVisits: number;
    totalPaid: number;
    totalDue: number;
  };
}

export interface RemedyRecord {
  id: string;
  name: string;
  common_name: string;
  category: string;
  available_potencies: string;
}

export interface CaseHistoryRecord {
  id: string;
  visit_id: string;
  patient_id: string;
  chief_complaints: string;
  present_illness: string;
  mental_symptoms: string;
  appetite: string;
  thirst: string;
  sweat: string;
  sleep: string;
  thermal_reaction: string;
  bowel_bladder: string;
  past_history: string;
  family_history: string;
  diagnosis: string;
  updated_at: string;
}

export interface ChamberSettings extends ChamberInfo {
  id: string;
  registration_body: string;
  chamber_address: string;
  chamber_phone: string;
  logo_url: string;
  default_visit_fee: number;
  default_follow_up_fee: number;
  default_medicine_charge: number;
}

export interface ClinicalVisitBundle {
  visit: VisitRecord;
  patient: PatientRecord;
  caseHistory: CaseHistoryRecord | null;
  prescription: PrescriptionRecord | null;
  payment: PaymentListItem | null;
  chamber: ChamberSettings;
}

export type ReportRange = 'daily' | 'monthly' | 'yearly';

export interface ReportSeriesPoint {
  label: string;
  patients: number;
  income: number;
}

export interface TopRemedyStat {
  remedy_name: string;
  count: number;
  unique_patients: number;
}

export interface ReportsOverviewData {
  range: ReportRange;
  summary: {
    totalPatients: number;
    rangeVisits: number;
    rangeIncome: number;
    totalOutstandingDue: number;
  };
  series: ReportSeriesPoint[];
  topRemedies: TopRemedyStat[];
  outstandingDues: Array<{
    patient_id: string;
    registration_no: string;
    patient_name: string;
    patient_mobile: string;
    total_due: number;
    last_payment_at: string;
  }>;
}

export interface AuditLogEntry {
  id: string;
  actor_email: string;
  actor_role: string;
  action: string;
  table_name: string;
  record_id: string;
  created_at: string;
}


export interface PrescriptionListItem extends PrescriptionRecord {
  registration_no: string;
  patient_name: string;
  patient_age: number;
  patient_gender: Gender;
  patient_mobile: string;
  visit_date: string;
  payment_id?: string | null;
  receipt_no?: string | null;
  total_amount?: number | null;
  paid_amount?: number | null;
  due_amount?: number | null;
  payment_method?: PaymentMethod | null;
}

export type PaymentMethod = 'cash' | 'bkash' | 'nagad';

export interface PaymentListItem extends PaymentRecord {
  registration_no: string;
  patient_name: string;
  patient_mobile: string;
  patient_age: number;
  patient_gender: Gender;
}

export interface DuePatientItem {
  patient_id: string;
  registration_no: string;
  patient_name: string;
  patient_mobile: string;
  total_due: number;
  last_payment_at: string;
  latest_due_payment_id: string;
}

export interface PaymentsOverviewData {
  payments: PaymentListItem[];
  duesList: DuePatientItem[];
  summary: {
    todayIncome: number;
    totalCollected: number;
    totalOutstandingDue: number;
    duesCount: number;
  };
  defaults: {
    visitFee: number;
    followUpFee: number;
    medicineCharge: number;
  };
  chamber: ChamberSettings;
}
