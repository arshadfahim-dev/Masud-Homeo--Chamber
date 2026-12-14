-- ============================================================================
-- Masud Homeo Chamber — Hardened PostgreSQL Schema, Constraints, RLS & RPCs
-- Phase 1 Migration (run after 001_initial_schema.sql in Supabase SQL Editor)
-- ============================================================================

-- 1. Clinic timezone date helper (Asia/Dhaka)
CREATE OR REPLACE FUNCTION public.clinic_today_date()
RETURNS DATE AS $$
  SELECT (NOW() AT TIME ZONE 'Asia/Dhaka')::DATE;
$$ LANGUAGE sql STABLE SET search_path = public;

-- 2. Harden updated_at trigger function search_path
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

-- 3. Staff Invites (11th table: Doctor-managed single Assistant Gmail allowlist)
CREATE TABLE IF NOT EXISTS public.staff_invites (
  slot TEXT PRIMARY KEY DEFAULT 'assistant' CHECK (slot = 'assistant'),
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 100),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_staff_invites_updated ON public.staff_invites;
CREATE TRIGGER trg_staff_invites_updated
  BEFORE UPDATE ON public.staff_invites
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 4. Enforce max 1 Doctor and max 1 Receptionist at database level
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_single_doctor
  ON public.staff_profiles ((role))
  WHERE role = 'doctor';

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_single_receptionist
  ON public.staff_profiles ((role))
  WHERE role = 'receptionist';

CREATE INDEX IF NOT EXISTS idx_staff_profiles_email_lower
  ON public.staff_profiles (LOWER(email));

-- 5. Enforce singleton chamber settings row
ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS singleton_guard BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  DELETE FROM public.settings a
  USING public.settings b
  WHERE a.ctid > b.ctid;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_settings_singleton_guard'
      AND conrelid = 'public.settings'::regclass
  ) THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT chk_settings_singleton_guard CHECK (singleton_guard = TRUE);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_settings_singleton
  ON public.settings (singleton_guard);

-- 6. Financial integrity check constraints on payments
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_payments_total_math'
      AND conrelid = 'public.payments'::regclass
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT chk_payments_total_math
      CHECK (
        ABS(total_amount - ROUND(GREATEST(0, visit_fee + medicine_charge - discount), 2)) <= 0.02
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_payments_balance_math'
      AND conrelid = 'public.payments'::regclass
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT chk_payments_balance_math
      CHECK (ABS((paid_amount + due_amount) - total_amount) <= 0.02);
  END IF;
END $$;

-- 7. Sync sequential counters safely with any existing seeded rows
DO $$
DECLARE
  max_pat BIGINT;
  max_rx BIGINT;
  max_mr BIGINT;
BEGIN
  SELECT COALESCE(MAX(NULLIF(regexp_replace(registration_no, '^HC-', ''), '')::BIGINT), 0)
    INTO max_pat FROM public.patients WHERE registration_no ~ '^HC-[0-9]+$';
  IF max_pat > 0 THEN
    PERFORM setval('public.patient_reg_seq', max_pat, true);
  END IF;

  SELECT COALESCE(MAX(NULLIF(regexp_replace(prescription_no, '^RX-', ''), '')::BIGINT), 0)
    INTO max_rx FROM public.prescriptions WHERE prescription_no ~ '^RX-[0-9]+$';
  IF max_rx > 0 THEN
    PERFORM setval('public.prescription_no_seq', max_rx, true);
  END IF;

  SELECT COALESCE(MAX(NULLIF(regexp_replace(receipt_no, '^MR-', ''), '')::BIGINT), 0)
    INTO max_mr FROM public.payments WHERE receipt_no ~ '^MR-[0-9]+$';
  IF max_mr > 0 THEN
    PERFORM setval('public.receipt_no_seq', max_mr, true);
  END IF;
END $$;

-- 8. Hardened Role Helper Functions (pinned search_path)
CREATE OR REPLACE FUNCTION public.is_active_staff()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_profiles
    WHERE id = auth.uid() AND is_active = TRUE
  );
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, auth;

CREATE OR REPLACE FUNCTION public.is_doctor()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_profiles
    WHERE id = auth.uid() AND role = 'doctor' AND is_active = TRUE
  );
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, auth;

-- 9. Guard patients UPDATE so only Doctor can soft-delete or modify registration_no
CREATE OR REPLACE FUNCTION public.guard_patient_update()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.registration_no IS DISTINCT FROM OLD.registration_no THEN
    RAISE EXCEPTION 'registration_no is immutable';
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    IF auth.role() <> 'service_role' AND NOT public.is_doctor() THEN
      RAISE EXCEPTION 'Only the Doctor can archive patient records';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

DROP TRIGGER IF EXISTS trg_guard_patient_update ON public.patients;
CREATE TRIGGER trg_guard_patient_update
  BEFORE UPDATE ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.guard_patient_update();

-- 10. Enable RLS on all 11 tables and replace weak policies
ALTER TABLE public.staff_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_histories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remedies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prescription_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Drop old 001 policies cleanly
DROP POLICY IF EXISTS "staff_read_own_or_doctor" ON public.staff_profiles;
DROP POLICY IF EXISTS "doctor_manage_staff" ON public.staff_profiles;
DROP POLICY IF EXISTS "staff_read_patients" ON public.patients;
DROP POLICY IF EXISTS "staff_insert_patients" ON public.patients;
DROP POLICY IF EXISTS "staff_update_patients" ON public.patients;
DROP POLICY IF EXISTS "block_hard_delete_patients" ON public.patients;
DROP POLICY IF EXISTS "staff_rw_visits" ON public.visits;
DROP POLICY IF EXISTS "staff_rw_case_histories" ON public.case_histories;
DROP POLICY IF EXISTS "staff_read_remedies" ON public.remedies;
DROP POLICY IF EXISTS "doctor_write_remedies" ON public.remedies;
DROP POLICY IF EXISTS "doctor_update_remedies" ON public.remedies;
DROP POLICY IF EXISTS "staff_rw_prescriptions" ON public.prescriptions;
DROP POLICY IF EXISTS "staff_rw_prescription_items" ON public.prescription_items;
DROP POLICY IF EXISTS "staff_rw_payments" ON public.payments;
DROP POLICY IF EXISTS "staff_read_settings" ON public.settings;
DROP POLICY IF EXISTS "doctor_write_settings" ON public.settings;
DROP POLICY IF EXISTS "staff_insert_audit_logs" ON public.audit_logs;
DROP POLICY IF EXISTS "doctor_read_audit_logs" ON public.audit_logs;

-- staff_profiles: self or doctor read; doctor manages receptionist only (cannot elevate or delete self)
CREATE POLICY "staff_profiles_select" ON public.staff_profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_doctor());

CREATE POLICY "staff_profiles_insert_doctor_only" ON public.staff_profiles
  FOR INSERT TO authenticated
  WITH CHECK (public.is_doctor() AND role = 'receptionist');

CREATE POLICY "staff_profiles_update_doctor_only" ON public.staff_profiles
  FOR UPDATE TO authenticated
  USING (public.is_doctor())
  WITH CHECK (public.is_doctor() AND (id = auth.uid() OR role = 'receptionist'));

CREATE POLICY "staff_profiles_delete_receptionist_only" ON public.staff_profiles
  FOR DELETE TO authenticated
  USING (public.is_doctor() AND role = 'receptionist' AND id <> auth.uid());

-- staff_invites: doctor manages assistant slot; invited email can read own invite
CREATE POLICY "staff_invites_select" ON public.staff_invites
  FOR SELECT TO authenticated
  USING (
    public.is_doctor()
    OR LOWER(email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );

CREATE POLICY "staff_invites_insert_doctor" ON public.staff_invites
  FOR INSERT TO authenticated
  WITH CHECK (public.is_doctor() AND slot = 'assistant');

CREATE POLICY "staff_invites_update_doctor" ON public.staff_invites
  FOR UPDATE TO authenticated
  USING (public.is_doctor())
  WITH CHECK (public.is_doctor() AND slot = 'assistant');

CREATE POLICY "staff_invites_delete_doctor" ON public.staff_invites
  FOR DELETE TO authenticated
  USING (public.is_doctor());

-- patients: active staff read/create/update demographics; hard DELETE forbidden
CREATE POLICY "patients_select_staff" ON public.patients
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "patients_insert_staff" ON public.patients
  FOR INSERT TO authenticated WITH CHECK (public.is_active_staff() AND deleted_at IS NULL);

CREATE POLICY "patients_update_staff" ON public.patients
  FOR UPDATE TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

CREATE POLICY "patients_block_delete" ON public.patients
  FOR DELETE TO authenticated USING (FALSE);

-- visits: active staff read/create/update; hard DELETE forbidden
CREATE POLICY "visits_select_staff" ON public.visits
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "visits_insert_staff" ON public.visits
  FOR INSERT TO authenticated WITH CHECK (public.is_active_staff());

CREATE POLICY "visits_update_staff" ON public.visits
  FOR UPDATE TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

CREATE POLICY "visits_block_delete" ON public.visits
  FOR DELETE TO authenticated USING (FALSE);

-- case_histories: active staff read; DOCTOR ONLY insert/update; DELETE forbidden
CREATE POLICY "case_histories_select_staff" ON public.case_histories
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "case_histories_insert_doctor" ON public.case_histories
  FOR INSERT TO authenticated WITH CHECK (public.is_doctor());

CREATE POLICY "case_histories_update_doctor" ON public.case_histories
  FOR UPDATE TO authenticated
  USING (public.is_doctor())
  WITH CHECK (public.is_doctor());

CREATE POLICY "case_histories_block_delete" ON public.case_histories
  FOR DELETE TO authenticated USING (FALSE);

-- remedies: active staff read; DOCTOR ONLY write/delete
CREATE POLICY "remedies_select_staff" ON public.remedies
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "remedies_insert_doctor" ON public.remedies
  FOR INSERT TO authenticated WITH CHECK (public.is_doctor());

CREATE POLICY "remedies_update_doctor" ON public.remedies
  FOR UPDATE TO authenticated
  USING (public.is_doctor())
  WITH CHECK (public.is_doctor());

CREATE POLICY "remedies_delete_doctor" ON public.remedies
  FOR DELETE TO authenticated USING (public.is_doctor());

-- prescriptions: active staff read (for printing); DOCTOR ONLY insert/update; DELETE forbidden
CREATE POLICY "prescriptions_select_staff" ON public.prescriptions
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "prescriptions_insert_doctor" ON public.prescriptions
  FOR INSERT TO authenticated WITH CHECK (public.is_doctor());

CREATE POLICY "prescriptions_update_doctor" ON public.prescriptions
  FOR UPDATE TO authenticated
  USING (public.is_doctor())
  WITH CHECK (public.is_doctor());

CREATE POLICY "prescriptions_block_delete" ON public.prescriptions
  FOR DELETE TO authenticated USING (FALSE);

-- prescription_items: active staff read; DOCTOR ONLY insert/update/delete
CREATE POLICY "prescription_items_select_staff" ON public.prescription_items
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "prescription_items_insert_doctor" ON public.prescription_items
  FOR INSERT TO authenticated WITH CHECK (public.is_doctor());

CREATE POLICY "prescription_items_update_doctor" ON public.prescription_items
  FOR UPDATE TO authenticated
  USING (public.is_doctor())
  WITH CHECK (public.is_doctor());

CREATE POLICY "prescription_items_delete_doctor" ON public.prescription_items
  FOR DELETE TO authenticated USING (public.is_doctor());

-- payments: active staff read/insert/update; hard DELETE forbidden
CREATE POLICY "payments_select_staff" ON public.payments
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "payments_insert_staff" ON public.payments
  FOR INSERT TO authenticated WITH CHECK (public.is_active_staff());

CREATE POLICY "payments_update_staff" ON public.payments
  FOR UPDATE TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

CREATE POLICY "payments_block_delete" ON public.payments
  FOR DELETE TO authenticated USING (FALSE);

-- settings: active staff read; DOCTOR ONLY insert/update; DELETE forbidden
CREATE POLICY "settings_select_staff" ON public.settings
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "settings_insert_doctor" ON public.settings
  FOR INSERT TO authenticated WITH CHECK (public.is_doctor());

CREATE POLICY "settings_update_doctor" ON public.settings
  FOR UPDATE TO authenticated
  USING (public.is_doctor())
  WITH CHECK (public.is_doctor());

CREATE POLICY "settings_block_delete" ON public.settings
  FOR DELETE TO authenticated USING (FALSE);

-- audit_logs: append-only (staff insert, doctor read, UPDATE/DELETE forbidden)
CREATE POLICY "audit_logs_insert_staff" ON public.audit_logs
  FOR INSERT TO authenticated WITH CHECK (public.is_active_staff());

CREATE POLICY "audit_logs_select_doctor" ON public.audit_logs
  FOR SELECT TO authenticated USING (public.is_doctor());

CREATE POLICY "audit_logs_block_update" ON public.audit_logs
  FOR UPDATE TO authenticated USING (FALSE);

CREATE POLICY "audit_logs_block_delete" ON public.audit_logs
  FOR DELETE TO authenticated USING (FALSE);

-- ============================================================================
-- 11. Atomic Transactional RPCs (server-only via service_role)
-- ============================================================================

-- 11a. Atomic Patient Registration + Optional Today's Queue Visit
CREATE OR REPLACE FUNCTION public.rpc_create_patient_with_visit(
  p_name TEXT,
  p_age INTEGER,
  p_gender TEXT,
  p_mobile TEXT,
  p_address TEXT,
  p_occupation TEXT,
  p_chief_complaint TEXT,
  p_add_to_queue BOOLEAN,
  p_actor_id UUID,
  p_actor_email TEXT,
  p_actor_role TEXT,
  p_ip_address TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_visit public.visits%ROWTYPE;
  v_today DATE := public.clinic_today_date();
  v_next_token INTEGER;
BEGIN
  INSERT INTO public.patients (
    name, age, gender, mobile, address, occupation, chief_complaint, created_by
  ) VALUES (
    p_name, p_age, p_gender, p_mobile, COALESCE(p_address, ''), COALESCE(p_occupation, ''), COALESCE(p_chief_complaint, ''), p_actor_id
  )
  RETURNING * INTO v_patient;

  INSERT INTO public.audit_logs (
    actor_id, actor_email, actor_role, action, table_name, record_id, new_data, ip_address
  ) VALUES (
    p_actor_id, COALESCE(p_actor_email, ''), COALESCE(p_actor_role, ''),
    'PATIENT_CREATED', 'patients', v_patient.id::TEXT,
    jsonb_build_object('registration_no', v_patient.registration_no, 'name', v_patient.name, 'mobile', v_patient.mobile),
    COALESCE(p_ip_address, '')
  );

  IF p_add_to_queue THEN
    PERFORM pg_advisory_xact_lock(hashtext('visit_token_' || v_today::TEXT));
    SELECT COALESCE(MAX(token_number), 0) + 1
      INTO v_next_token
      FROM public.visits
      WHERE visit_date = v_today;

    INSERT INTO public.visits (
      patient_id, visit_date, visit_type, queue_status, token_number, notes, created_by
    ) VALUES (
      v_patient.id, v_today, 'new', 'waiting', v_next_token, COALESCE(p_chief_complaint, ''), p_actor_id
    )
    RETURNING * INTO v_visit;

    INSERT INTO public.audit_logs (
      actor_id, actor_email, actor_role, action, table_name, record_id, new_data, ip_address
    ) VALUES (
      p_actor_id, COALESCE(p_actor_email, ''), COALESCE(p_actor_role, ''),
      'VISIT_CREATED', 'visits', v_visit.id::TEXT,
      jsonb_build_object('patient_id', v_patient.id, 'visit_type', 'new', 'token_number', v_next_token),
      COALESCE(p_ip_address, '')
    );

    RETURN jsonb_build_object('patient', to_jsonb(v_patient), 'visit', to_jsonb(v_visit));
  END IF;

  RETURN jsonb_build_object('patient', to_jsonb(v_patient), 'visit', NULL);
END;
$$;

-- 11b. Atomic Prescription Upsert + Items Replacement + Mark Visit Done
CREATE OR REPLACE FUNCTION public.rpc_upsert_prescription_with_items(
  p_visit_id UUID,
  p_diagnosis TEXT,
  p_advice TEXT,
  p_next_follow_up_date DATE,
  p_mark_done BOOLEAN,
  p_items JSONB,
  p_actor_id UUID,
  p_actor_email TEXT,
  p_actor_role TEXT,
  p_ip_address TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_visit RECORD;
  v_rx public.prescriptions%ROWTYPE;
  v_existing_id UUID;
  v_item JSONB;
  v_idx INTEGER := 0;
  v_remedy_id UUID;
  v_items_out JSONB;
BEGIN
  SELECT v.id, v.patient_id
    INTO v_visit
    FROM public.visits v
    JOIN public.patients p ON p.id = v.patient_id
    WHERE v.id = p_visit_id AND p.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VISIT_NOT_FOUND';
  END IF;

  SELECT id INTO v_existing_id
    FROM public.prescriptions
    WHERE visit_id = v_visit.id
    LIMIT 1
    FOR UPDATE;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.prescriptions
      SET diagnosis = COALESCE(p_diagnosis, ''),
          advice = COALESCE(p_advice, ''),
          next_follow_up_date = p_next_follow_up_date
      WHERE id = v_existing_id
      RETURNING * INTO v_rx;

    DELETE FROM public.prescription_items WHERE prescription_id = v_existing_id;
  ELSE
    INSERT INTO public.prescriptions (
      visit_id, patient_id, diagnosis, advice, next_follow_up_date, created_by
    ) VALUES (
      v_visit.id, v_visit.patient_id, COALESCE(p_diagnosis, ''), COALESCE(p_advice, ''), p_next_follow_up_date, p_actor_id
    )
    RETURNING * INTO v_rx;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := v_idx + 1;
    SELECT id INTO v_remedy_id
      FROM public.remedies
      WHERE LOWER(name) = LOWER(TRIM(v_item ->> 'remedy_name'))
      LIMIT 1;

    INSERT INTO public.prescription_items (
      prescription_id, remedy_id, remedy_name, potency, dose, instructions, duration, sort_order
    ) VALUES (
      v_rx.id,
      v_remedy_id,
      TRIM(v_item ->> 'remedy_name'),
      TRIM(v_item ->> 'potency'),
      COALESCE(TRIM(v_item ->> 'dose'), ''),
      COALESCE(TRIM(v_item ->> 'instructions'), ''),
      COALESCE(TRIM(v_item ->> 'duration'), ''),
      v_idx
    );
  END LOOP;

  IF p_mark_done THEN
    UPDATE public.visits SET queue_status = 'done' WHERE id = v_visit.id;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id, actor_email, actor_role, action, table_name, record_id, new_data, ip_address
  ) VALUES (
    p_actor_id, COALESCE(p_actor_email, ''), COALESCE(p_actor_role, ''),
    CASE WHEN v_existing_id IS NOT NULL THEN 'PRESCRIPTION_UPDATED' ELSE 'PRESCRIPTION_CREATED' END,
    'prescriptions', v_rx.id::TEXT,
    jsonb_build_object('diagnosis', v_rx.diagnosis, 'itemsCount', v_idx, 'next_follow_up_date', p_next_follow_up_date),
    COALESCE(p_ip_address, '')
  );

  SELECT COALESCE(jsonb_agg(to_jsonb(pi) ORDER BY pi.sort_order ASC), '[]'::JSONB)
    INTO v_items_out
    FROM public.prescription_items pi
    WHERE pi.prescription_id = v_rx.id;

  RETURN to_jsonb(v_rx) || jsonb_build_object('items', v_items_out);
END;
$$;

-- 11c. Atomic Due Collection (Single Receipt or FIFO Across All Patient Dues)
CREATE OR REPLACE FUNCTION public.rpc_collect_payment_due(
  p_payment_id UUID,
  p_amount_paid NUMERIC,
  p_payment_method TEXT,
  p_notes TEXT,
  p_apply_to_all BOOLEAN,
  p_actor_id UUID,
  p_actor_email TEXT,
  p_actor_role TEXT,
  p_ip_address TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_target public.payments%ROWTYPE;
  v_row public.payments%ROWTYPE;
  v_remaining NUMERIC := ROUND(p_amount_paid, 2);
  v_applied NUMERIC;
  v_new_paid NUMERIC;
  v_new_due NUMERIC;
  v_suffix TEXT;
  v_updated_notes TEXT;
  v_last_id UUID;
  v_out JSONB;
BEGIN
  SELECT pay.* INTO v_target
    FROM public.payments pay
    JOIN public.patients p ON p.id = pay.patient_id
    WHERE pay.id = p_payment_id AND p.deleted_at IS NULL
    FOR UPDATE OF pay;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAYMENT_NOT_FOUND';
  END IF;

  IF v_target.due_amount <= 0 THEN
    RAISE EXCEPTION 'NO_REMAINING_DUE';
  END IF;

  v_last_id := v_target.id;
  v_suffix := CASE
    WHEN COALESCE(TRIM(p_notes), '') <> '' THEN ' | Due collected (' || p_payment_method || '): ' || TRIM(p_notes)
    ELSE ' | Due collected (' || p_payment_method || ')'
  END;

  FOR v_row IN
    SELECT * FROM public.payments
    WHERE (p_apply_to_all AND patient_id = v_target.patient_id AND due_amount > 0)
       OR (NOT p_apply_to_all AND id = v_target.id)
    ORDER BY created_at ASC
    FOR UPDATE
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_applied := ROUND(LEAST(v_remaining, v_row.due_amount), 2);
    CONTINUE WHEN v_applied <= 0;

    v_new_paid := ROUND(v_row.paid_amount + v_applied, 2);
    v_new_due := ROUND(GREATEST(0, v_row.due_amount - v_applied), 2);
    v_updated_notes := LEFT(TRIM(regexp_replace(COALESCE(v_row.notes, '') || v_suffix, '^\s*\|\s*', '')), 500);

    UPDATE public.payments
      SET paid_amount = v_new_paid,
          due_amount = v_new_due,
          payment_method = p_payment_method,
          notes = v_updated_notes
      WHERE id = v_row.id;

    v_last_id := v_row.id;
    v_remaining := ROUND(v_remaining - v_applied, 2);

    INSERT INTO public.audit_logs (
      actor_id, actor_email, actor_role, action, table_name, record_id, old_data, new_data, ip_address
    ) VALUES (
      p_actor_id, COALESCE(p_actor_email, ''), COALESCE(p_actor_role, ''),
      'DUE_COLLECTED', 'payments', v_row.id::TEXT,
      jsonb_build_object('paid_amount', v_row.paid_amount, 'due_amount', v_row.due_amount),
      jsonb_build_object('paid_amount', v_new_paid, 'due_amount', v_new_due, 'collected', v_applied, 'method', p_payment_method),
      COALESCE(p_ip_address, '')
    );
  END LOOP;

  SELECT to_jsonb(pay) || jsonb_build_object(
    'registration_no', p.registration_no,
    'patient_name', p.name,
    'patient_mobile', p.mobile,
    'patient_age', p.age,
    'patient_gender', p.gender
  )
  INTO v_out
  FROM public.payments pay
  JOIN public.patients p ON p.id = pay.patient_id
  WHERE pay.id = v_last_id;

  RETURN v_out;
END;
$$;

-- 11d. Atomic Visit-Linked Payment Upsert
CREATE OR REPLACE FUNCTION public.rpc_upsert_visit_payment(
  p_visit_id UUID,
  p_visit_fee NUMERIC,
  p_medicine_charge NUMERIC,
  p_discount NUMERIC,
  p_paid_amount NUMERIC,
  p_payment_method TEXT,
  p_notes TEXT,
  p_actor_id UUID,
  p_actor_email TEXT,
  p_actor_role TEXT,
  p_ip_address TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_visit RECORD;
  v_existing public.payments%ROWTYPE;
  v_total NUMERIC := ROUND(GREATEST(0, p_visit_fee + p_medicine_charge - p_discount), 2);
  v_paid NUMERIC := ROUND(LEAST(GREATEST(0, p_paid_amount), v_total), 2);
  v_due NUMERIC := ROUND(GREATEST(0, v_total - v_paid), 2);
  v_target_id UUID;
  v_out JSONB;
BEGIN
  SELECT v.id, v.patient_id
    INTO v_visit
    FROM public.visits v
    JOIN public.patients p ON p.id = v.patient_id
    WHERE v.id = p_visit_id AND p.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VISIT_OR_PATIENT_NOT_FOUND';
  END IF;

  SELECT * INTO v_existing
    FROM public.payments
    WHERE visit_id = v_visit.id
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

  IF FOUND THEN
    v_target_id := v_existing.id;
    UPDATE public.payments
      SET visit_fee = p_visit_fee,
          medicine_charge = p_medicine_charge,
          discount = p_discount,
          total_amount = v_total,
          paid_amount = v_paid,
          due_amount = v_due,
          payment_method = p_payment_method,
          notes = COALESCE(p_notes, '')
      WHERE id = v_target_id;

    INSERT INTO public.audit_logs (
      actor_id, actor_email, actor_role, action, table_name, record_id, new_data, ip_address
    ) VALUES (
      p_actor_id, COALESCE(p_actor_email, ''), COALESCE(p_actor_role, ''),
      'PAYMENT_UPDATED', 'payments', v_target_id::TEXT,
      jsonb_build_object('receipt_no', v_existing.receipt_no, 'visit_id', v_visit.id, 'total_amount', v_total, 'paid_amount', v_paid, 'due_amount', v_due, 'method', p_payment_method),
      COALESCE(p_ip_address, '')
    );
  ELSE
    INSERT INTO public.payments (
      visit_id, patient_id, visit_fee, medicine_charge, discount,
      total_amount, paid_amount, due_amount, payment_method, notes, received_by
    ) VALUES (
      v_visit.id, v_visit.patient_id, p_visit_fee, p_medicine_charge, p_discount,
      v_total, v_paid, v_due, p_payment_method, COALESCE(p_notes, ''), p_actor_id
    )
    RETURNING * INTO v_existing;
    v_target_id := v_existing.id;

    INSERT INTO public.audit_logs (
      actor_id, actor_email, actor_role, action, table_name, record_id, new_data, ip_address
    ) VALUES (
      p_actor_id, COALESCE(p_actor_email, ''), COALESCE(p_actor_role, ''),
      'PAYMENT_RECORDED', 'payments', v_target_id::TEXT,
      jsonb_build_object('receipt_no', v_existing.receipt_no, 'visit_id', v_visit.id, 'patient_id', v_visit.patient_id, 'total_amount', v_total, 'paid_amount', v_paid, 'due_amount', v_due, 'method', p_payment_method),
      COALESCE(p_ip_address, '')
    );
  END IF;

  SELECT to_jsonb(pay) || jsonb_build_object(
    'registration_no', p.registration_no,
    'patient_name', p.name,
    'patient_mobile', p.mobile,
    'patient_age', p.age,
    'patient_gender', p.gender
  )
  INTO v_out
  FROM public.payments pay
  JOIN public.patients p ON p.id = pay.patient_id
  WHERE pay.id = v_target_id;

  RETURN v_out;
END;
$$;

-- Restrict transactional RPCs exclusively to service_role (never callable anonymously or directly by browser clients)
REVOKE ALL ON FUNCTION public.rpc_create_patient_with_visit(TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_patient_with_visit(TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_upsert_prescription_with_items(UUID, TEXT, TEXT, DATE, BOOLEAN, JSONB, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_upsert_prescription_with_items(UUID, TEXT, TEXT, DATE, BOOLEAN, JSONB, UUID, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_collect_payment_due(UUID, NUMERIC, TEXT, TEXT, BOOLEAN, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_collect_payment_due(UUID, NUMERIC, TEXT, TEXT, BOOLEAN, UUID, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_upsert_visit_payment(UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_upsert_visit_payment(UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT, TEXT, TEXT) TO service_role;
