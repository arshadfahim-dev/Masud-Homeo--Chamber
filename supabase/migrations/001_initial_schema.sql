-- ============================================================================
-- Masud Homeo Chamber — Initial Supabase / PostgreSQL Schema & RLS Migration
-- Doctor: Dr. Mazharul Islam Masud (Bangladesh)
-- ============================================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ============================================================================
-- 1. STAFF PROFILES (links Supabase Auth users to clinical roles)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.staff_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('doctor', 'receptionist')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. PATIENTS (with soft delete & auto-generated registration_no HC-0001...)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.patient_reg_seq START 1 INCREMENT 1;

CREATE TABLE IF NOT EXISTS public.patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_no TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  age INTEGER CHECK (age >= 0 AND age <= 130),
  gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'other')),
  mobile TEXT NOT NULL,
  address TEXT DEFAULT '',
  occupation TEXT DEFAULT '',
  chief_complaint TEXT DEFAULT '',
  deleted_at TIMESTAMPTZ DEFAULT NULL,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patients_registration_no ON public.patients (registration_no);
CREATE INDEX IF NOT EXISTS idx_patients_mobile ON public.patients (mobile);
CREATE INDEX IF NOT EXISTS idx_patients_name ON public.patients (name);
CREATE INDEX IF NOT EXISTS idx_patients_name_trgm ON public.patients USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_patients_active ON public.patients (deleted_at) WHERE deleted_at IS NULL;

-- ============================================================================
-- 3. VISITS & TODAY'S QUEUE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  visit_date DATE NOT NULL DEFAULT CURRENT_DATE,
  visit_type TEXT NOT NULL CHECK (visit_type IN ('new', 'follow_up')),
  queue_status TEXT NOT NULL DEFAULT 'waiting' CHECK (queue_status IN ('waiting', 'in_progress', 'done')),
  token_number INTEGER NOT NULL DEFAULT 1,
  notes TEXT DEFAULT '',
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_visits_date_status ON public.visits (visit_date, queue_status);
CREATE INDEX IF NOT EXISTS idx_visits_patient_id ON public.visits (patient_id);

-- ============================================================================
-- 4. CASE HISTORIES (Homeopathy-specific constitutional & physical generals)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.case_histories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id UUID NOT NULL UNIQUE REFERENCES public.visits(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  chief_complaints TEXT DEFAULT '',
  present_illness TEXT DEFAULT '',
  mental_symptoms TEXT DEFAULT '',
  appetite TEXT DEFAULT '',
  thirst TEXT DEFAULT '',
  sweat TEXT DEFAULT '',
  sleep TEXT DEFAULT '',
  thermal_reaction TEXT DEFAULT '',
  bowel_bladder TEXT DEFAULT '',
  past_history TEXT DEFAULT '',
  family_history TEXT DEFAULT '',
  diagnosis TEXT DEFAULT '',
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_case_histories_patient_id ON public.case_histories (patient_id);

-- ============================================================================
-- 5. REMEDIES (Autocomplete master list)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.remedies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  common_name TEXT DEFAULT '',
  category TEXT DEFAULT 'Polychrest',
  available_potencies TEXT[] NOT NULL DEFAULT ARRAY['6C', '30C', '200C', '1M', '10M'],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_remedies_name_trgm ON public.remedies USING gin (name gin_trgm_ops);

-- ============================================================================
-- 6. PRESCRIPTIONS & PRESCRIPTION ITEMS
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.prescription_no_seq START 1 INCREMENT 1;

CREATE TABLE IF NOT EXISTS public.prescriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_no TEXT UNIQUE NOT NULL,
  visit_id UUID NOT NULL REFERENCES public.visits(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  diagnosis TEXT DEFAULT '',
  advice TEXT DEFAULT '',
  next_follow_up_date DATE,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prescriptions_patient_id ON public.prescriptions (patient_id);
CREATE INDEX IF NOT EXISTS idx_prescriptions_follow_up ON public.prescriptions (next_follow_up_date);

CREATE TABLE IF NOT EXISTS public.prescription_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id UUID NOT NULL REFERENCES public.prescriptions(id) ON DELETE CASCADE,
  remedy_id UUID REFERENCES public.remedies(id) ON DELETE SET NULL,
  remedy_name TEXT NOT NULL,
  potency TEXT NOT NULL,
  dose TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  duration TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prescription_items_rx_id ON public.prescription_items (prescription_id);

-- ============================================================================
-- 7. PAYMENTS
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.receipt_no_seq START 1 INCREMENT 1;

CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no TEXT UNIQUE NOT NULL,
  visit_id UUID REFERENCES public.visits(id) ON DELETE SET NULL,
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  visit_fee NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (visit_fee >= 0),
  medicine_charge NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (medicine_charge >= 0),
  discount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  paid_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  due_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (due_amount >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bkash', 'nagad')),
  notes TEXT DEFAULT '',
  received_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_patient_id ON public.payments (patient_id);
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON public.payments (created_at);
CREATE INDEX IF NOT EXISTS idx_payments_due ON public.payments (due_amount) WHERE due_amount > 0;

-- ============================================================================
-- 8. SETTINGS (Single-row chamber configuration)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_name TEXT NOT NULL DEFAULT 'Masud Homeo Chamber',
  chamber_name_bn TEXT NOT NULL DEFAULT 'মাসুদ হোমিও চেম্বার',
  doctor_name TEXT NOT NULL DEFAULT 'Dr. Mazharul Islam Masud',
  doctor_name_bn TEXT NOT NULL DEFAULT 'ডা. মাজহারুল ইসলাম মাসুদ',
  qualifications TEXT NOT NULL DEFAULT 'DHMS (Dhaka), BHMS',
  registration_body TEXT NOT NULL DEFAULT 'Bangladesh Homeopathic Board',
  chamber_address TEXT NOT NULL DEFAULT 'Dhaka, Bangladesh',
  chamber_phone TEXT NOT NULL DEFAULT '+880 1700-000000',
  logo_url TEXT DEFAULT '',
  default_visit_fee NUMERIC(10, 2) NOT NULL DEFAULT 500,
  default_follow_up_fee NUMERIC(10, 2) NOT NULL DEFAULT 300,
  default_medicine_charge NUMERIC(10, 2) NOT NULL DEFAULT 200,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 9. AUDIT LOGS (Immutable record of all clinical & admin changes)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES auth.users(id),
  actor_email TEXT DEFAULT '',
  actor_role TEXT DEFAULT '',
  action TEXT NOT NULL,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  old_data JSONB,
  new_data JSONB,
  ip_address TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_record ON public.audit_logs (table_name, record_id);

-- ============================================================================
-- TRIGGERS: Auto timestamps & auto-generated codes (HC-0001, RX-0001, MR-0001)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.generate_registration_no()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.registration_no IS NULL OR NEW.registration_no = '' THEN
    NEW.registration_no := 'HC-' || LPAD(nextval('public.patient_reg_seq')::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.generate_prescription_no()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.prescription_no IS NULL OR NEW.prescription_no = '' THEN
    NEW.prescription_no := 'RX-' || LPAD(nextval('public.prescription_no_seq')::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.generate_receipt_no()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.receipt_no IS NULL OR NEW.receipt_no = '' THEN
    NEW.receipt_no := 'MR-' || LPAD(nextval('public.receipt_no_seq')::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_patients_reg_no BEFORE INSERT ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.generate_registration_no();
CREATE TRIGGER trg_prescriptions_no BEFORE INSERT ON public.prescriptions
  FOR EACH ROW EXECUTE FUNCTION public.generate_prescription_no();
CREATE TRIGGER trg_payments_receipt_no BEFORE INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.generate_receipt_no();

CREATE TRIGGER trg_staff_profiles_updated BEFORE UPDATE ON public.staff_profiles FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
CREATE TRIGGER trg_patients_updated BEFORE UPDATE ON public.patients FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
CREATE TRIGGER trg_visits_updated BEFORE UPDATE ON public.visits FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
CREATE TRIGGER trg_case_histories_updated BEFORE UPDATE ON public.case_histories FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
CREATE TRIGGER trg_remedies_updated BEFORE UPDATE ON public.remedies FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
CREATE TRIGGER trg_prescriptions_updated BEFORE UPDATE ON public.prescriptions FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
CREATE TRIGGER trg_prescription_items_updated BEFORE UPDATE ON public.prescription_items FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
CREATE TRIGGER trg_payments_updated BEFORE UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
CREATE TRIGGER trg_settings_updated BEFORE UPDATE ON public.settings FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ============================================================================
-- ROLE HELPER FUNCTIONS FOR ROW LEVEL SECURITY
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_active_staff()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_profiles
    WHERE id = auth.uid() AND is_active = TRUE
  );
$$ LANGUAGE sql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.is_doctor()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_profiles
    WHERE id = auth.uid() AND role = 'doctor' AND is_active = TRUE
  );
$$ LANGUAGE sql SECURITY DEFINER STABLE;

-- ============================================================================
-- ROW LEVEL SECURITY (Enabled on EVERY table; authenticated staff only)
-- ============================================================================
ALTER TABLE public.staff_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_histories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remedies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prescription_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- staff_profiles: users can read own profile; doctor manages all staff
CREATE POLICY "staff_read_own_or_doctor" ON public.staff_profiles
  FOR SELECT TO authenticated USING (id = auth.uid() OR public.is_doctor());
CREATE POLICY "doctor_manage_staff" ON public.staff_profiles
  FOR ALL TO authenticated USING (public.is_doctor()) WITH CHECK (public.is_doctor());

-- patients: authenticated active staff can select/insert/update; hard DELETE forbidden (soft delete only)
CREATE POLICY "staff_read_patients" ON public.patients
  FOR SELECT TO authenticated USING (public.is_active_staff());
CREATE POLICY "staff_insert_patients" ON public.patients
  FOR INSERT TO authenticated WITH CHECK (public.is_active_staff());
CREATE POLICY "staff_update_patients" ON public.patients
  FOR UPDATE TO authenticated USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());
CREATE POLICY "block_hard_delete_patients" ON public.patients
  FOR DELETE TO authenticated USING (FALSE);

-- visits
CREATE POLICY "staff_rw_visits" ON public.visits
  FOR ALL TO authenticated USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());

-- case_histories
CREATE POLICY "staff_rw_case_histories" ON public.case_histories
  FOR ALL TO authenticated USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());

-- remedies
CREATE POLICY "staff_read_remedies" ON public.remedies
  FOR SELECT TO authenticated USING (public.is_active_staff());
CREATE POLICY "doctor_write_remedies" ON public.remedies
  FOR INSERT TO authenticated WITH CHECK (public.is_doctor());
CREATE POLICY "doctor_update_remedies" ON public.remedies
  FOR UPDATE TO authenticated USING (public.is_doctor()) WITH CHECK (public.is_doctor());

-- prescriptions & items
CREATE POLICY "staff_rw_prescriptions" ON public.prescriptions
  FOR ALL TO authenticated USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());
CREATE POLICY "staff_rw_prescription_items" ON public.prescription_items
  FOR ALL TO authenticated USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());

-- payments
CREATE POLICY "staff_rw_payments" ON public.payments
  FOR ALL TO authenticated USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());

-- settings: active staff can read chamber letterhead info; only doctor can modify
CREATE POLICY "staff_read_settings" ON public.settings
  FOR SELECT TO authenticated USING (public.is_active_staff());
CREATE POLICY "doctor_write_settings" ON public.settings
  FOR ALL TO authenticated USING (public.is_doctor()) WITH CHECK (public.is_doctor());

-- audit_logs: active staff can insert logs; only doctor can inspect logs
CREATE POLICY "staff_insert_audit_logs" ON public.audit_logs
  FOR INSERT TO authenticated WITH CHECK (public.is_active_staff());
CREATE POLICY "doctor_read_audit_logs" ON public.audit_logs
  FOR SELECT TO authenticated USING (public.is_doctor());
