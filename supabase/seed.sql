-- ============================================================================
-- Masud Homeo Chamber — Seed Data (Chamber Settings, Remedies, 10 Patients)
-- Run after 001_initial_schema.sql
-- ============================================================================

-- 1. Default Chamber Settings
INSERT INTO public.settings (
  chamber_name,
  chamber_name_bn,
  doctor_name,
  doctor_name_bn,
  qualifications,
  registration_body,
  chamber_address,
  chamber_phone,
  default_visit_fee,
  default_follow_up_fee,
  default_medicine_charge
)
VALUES (
  'Masud Homeo Chamber',
  'মাসুদ হোমিও চেম্বার',
  'Dr. Mazharul Islam Masud',
  'ডা. মাজহারুল ইসলাম মাসুদ',
  'DHMS (Dhaka), BHMS',
  'Bangladesh Homeopathic Board (Reg. No. 24189)',
  'House 14, Road 6, Dhanmondi, Dhaka-1205, Bangladesh',
  '+880 1711-000111',
  500,
  300,
  200
)
ON CONFLICT DO NOTHING;

-- 2. Classic Homeopathic Remedies Master List (Autocomplete)
INSERT INTO public.remedies (name, common_name, category) VALUES
  ('Aconitum Napellus', 'Monkshood', 'Acute'),
  ('Apis Mellifica', 'Honey Bee', 'Acute'),
  ('Arnica Montana', 'Leopards Bane', 'Trauma & Acute'),
  ('Arsenicum Album', 'White Arsenic', 'Polychrest'),
  ('Belladonna', 'Deadly Nightshade', 'Polychrest'),
  ('Bryonia Alba', 'Wild Hops', 'Polychrest'),
  ('Calcarea Carbonica', 'Calcium Carbonate', 'Constitutional'),
  ('Calendula Officinalis', 'Marigold', 'Antiseptic'),
  ('Cantharis Vesicatoria', 'Spanish Fly', 'Urinary'),
  ('Carbo Vegetabilis', 'Vegetable Charcoal', 'Digestive'),
  ('Causticum', 'Hahnemanns Causticum', 'Chronic'),
  ('Chamomilla', 'German Chamomile', 'Pediatric'),
  ('China Officinalis', 'Cinchona Bark', 'Debility'),
  ('Conium Maculatum', 'Poison Hemlock', 'Glandular'),
  ('Drosera Rotundifolia', 'Sundew', 'Respiratory'),
  ('Dulcamara', 'Bitter-sweet', 'Respiratory'),
  ('Eupatorium Perfoliatum', 'Boneset', 'Fever'),
  ('Ferrum Phosphoricum', 'Iron Phosphate', 'Tissue Salt'),
  ('Gelsemium Sempervirens', 'Yellow Jasmine', 'Acute & Nerve'),
  ('Graphites', 'Black Lead', 'Skin & Constitutional'),
  ('Hepar Sulphuris Calcareum', 'Calcium Sulphide', 'Suppuration'),
  ('Hypericum Perforatum', 'St. Johns Wort', 'Nerve Injury'),
  ('Ignatia Amara', 'St. Ignatius Bean', 'Emotional'),
  ('Ipecacuanha', 'Ipecac Root', 'Respiratory & GI'),
  ('Kali Bichromicum', 'Potassium Dichromate', 'Sinus & Mucous'),
  ('Kali Carbonicum', 'Potassium Carbonate', 'Constitutional'),
  ('Lachesis Mutus', 'Bushmaster Venom', 'Constitutional'),
  ('Ledum Palustre', 'Marsh Tea', 'Joint & Puncture'),
  ('Lycopodium Clavatum', 'Club Moss', 'Polychrest'),
  ('Magnesia Phosphorica', 'Magnesium Phosphate', 'Spasmodic'),
  ('Mercurius Solubilis', 'Quicksilver', 'Polychrest'),
  ('Natrum Muriaticum', 'Common Salt', 'Polychrest'),
  ('Nux Vomica', 'Poison Nut', 'Polychrest'),
  ('Phosphorus', 'Phosphorus', 'Polychrest'),
  ('Podophyllum Peltatum', 'May Apple', 'Gastrointestinal'),
  ('Pulsatilla Nigricans', 'Wind Flower', 'Polychrest'),
  ('Rhus Toxicodendron', 'Poison Ivy', 'Musculoskeletal'),
  ('Ruta Graveolens', 'Rue', 'Tendon & Eye'),
  ('Sepia Officinalis', 'Cuttlefish Ink', 'Constitutional'),
  ('Silicea Terra', 'Pure Flint', 'Constitutional'),
  ('Spongia Tosta', 'Roasted Sponge', 'Respiratory'),
  ('Staphysagria', 'Stavesacre', 'Emotional & Surgical'),
  ('Sulphur', 'Brimstone', 'Polychrest'),
  ('Thuja Occidentalis', 'Arbor Vitae', 'Sycotic')
ON CONFLICT (name) DO NOTHING;

-- 3. 10 Dummy Bangladeshi Patients + Visits + Case Histories + Rx + Payments
DO $$
DECLARE
  p1 UUID; p2 UUID; p3 UUID; p4 UUID; p5 UUID;
  p6 UUID; p7 UUID; p8 UUID; p9 UUID; p10 UUID;
  v1 UUID; v2 UUID; v3 UUID; v4 UUID; v5 UUID;
  rx1 UUID; rx2 UUID;
BEGIN
  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Rahima Begum', 42, 'female', '01712345601', 'Mirpur-10, Dhaka', 'Homemaker', 'Chronic migraine & acidity worse before sunset')
  RETURNING id INTO p1;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Kamal Uddin', 54, 'male', '01819223302', 'Uttara Sector-7, Dhaka', 'Retired Banker', 'Osteoarthritis of right knee, worse on first motion')
  RETURNING id INTO p2;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Nusrat Jahan', 26, 'female', '01911445503', 'Banani, Dhaka', 'School Teacher', 'Allergic rhinitis & frequent sneezing in the morning')
  RETURNING id INTO p3;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Tariqul Islam', 35, 'male', '01755667704', 'Mohammadpur, Dhaka', 'Software Engineer', 'Gastric bloating, constipation & work stress')
  RETURNING id INTO p4;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Farida Yasmin', 31, 'female', '01612778805', 'Agrabad, Chattogram', 'Accountant', 'Irregular menses & hair fall after childbirth')
  RETURNING id INTO p5;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Rafiqul Haque', 61, 'male', '01715889906', 'Zindabazar, Sylhet', 'Businessman', 'Dry nocturnal cough & wheezing in damp weather')
  RETURNING id INTO p6;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Tasnim Akter', 8, 'female', '01822334407', 'Badda, Dhaka', 'Student', 'Recurrent tonsillitis with painful swallowing')
  RETURNING id INTO p7;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Shafiqur Rahman', 47, 'male', '01933445508', 'Jatrabari, Dhaka', 'Shop Owner', 'Eczema on ankles with intense burning and itching at night')
  RETURNING id INTO p8;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Momena Khatun', 66, 'female', '01744556609', 'Rajshahi Sadar', 'Retired Teacher', 'Vertigo when turning in bed & disturbed sleep')
  RETURNING id INTO p9;

  INSERT INTO public.patients (name, age, gender, mobile, address, occupation, chief_complaint)
  VALUES ('Jahangir Alam', 29, 'male', '01555667710', 'Dhanmondi, Dhaka', 'Graphic Designer', 'Cervical spondylosis stiffness & eye strain')
  RETURNING id INTO p10;

  -- Today's queue visits
  INSERT INTO public.visits (patient_id, visit_date, visit_type, queue_status, token_number)
  VALUES (p1, CURRENT_DATE, 'follow_up', 'done', 1) RETURNING id INTO v1;

  INSERT INTO public.visits (patient_id, visit_date, visit_type, queue_status, token_number)
  VALUES (p2, CURRENT_DATE, 'new', 'done', 2) RETURNING id INTO v2;

  INSERT INTO public.visits (patient_id, visit_date, visit_type, queue_status, token_number)
  VALUES (p3, CURRENT_DATE, 'follow_up', 'in_progress', 3) RETURNING id INTO v3;

  INSERT INTO public.visits (patient_id, visit_date, visit_type, queue_status, token_number)
  VALUES (p4, CURRENT_DATE, 'new', 'waiting', 4) RETURNING id INTO v4;

  INSERT INTO public.visits (patient_id, visit_date, visit_type, queue_status, token_number)
  VALUES (p5, CURRENT_DATE, 'follow_up', 'waiting', 5) RETURNING id INTO v5;

  -- Sample Case Histories
  INSERT INTO public.case_histories (
    visit_id, patient_id, chief_complaints, mental_symptoms, appetite, thirst, sweat, sleep, thermal_reaction, past_history, family_history, diagnosis
  ) VALUES
  (v1, p1, 'Throbbing headache on right temple, sour eructation', 'Irritable when hungry, prefers company', 'Moderate, craves warm food', 'Small sips frequently', 'Scanty, warm', 'Light sleep, wakes at 3 AM', 'Chilly patient', 'Typhoid 10 years ago', 'Mother had migraine', 'Migraine with Dyspepsia'),
  (v2, p2, 'Right knee pain and stiffness on rising, better after walking', 'Restless, anxious about health', 'Good', 'Thirsty for cold water', 'Profuse on forehead', 'Disturbed by joint pain', 'Chilly, worse damp cold', 'No major surgery', 'Father had arthritis', 'Osteoarthritis (Right Knee)');

  -- Sample Prescriptions
  INSERT INTO public.prescriptions (visit_id, patient_id, diagnosis, advice, next_follow_up_date)
  VALUES (v1, p1, 'Migraine with Dyspepsia', 'Avoid spicy food and late dinner. Take 20 mins evening walk.', CURRENT_DATE + INTERVAL '14 days')
  RETURNING id INTO rx1;

  INSERT INTO public.prescriptions (visit_id, patient_id, diagnosis, advice, next_follow_up_date)
  VALUES (v2, p2, 'Osteoarthritis (Right Knee)', 'Warm compress on knee twice daily. Avoid climbing stairs unnecessarily.', CURRENT_DATE + INTERVAL '10 days')
  RETURNING id INTO rx2;

  INSERT INTO public.prescription_items (prescription_id, remedy_name, potency, dose, instructions, duration, sort_order) VALUES
  (rx1, 'Lycopodium Clavatum', '200C', '4 globules', 'Once daily at morning on empty stomach', '14 days', 1),
  (rx1, 'Nux Vomica', '30C', '4 globules', 'At bedtime if acidity persists', '7 days', 2),
  (rx2, 'Rhus Toxicodendron', '200C', '5 drops in 1 tbsp water', 'Twice daily before meals', '10 days', 1);

  -- Sample Payments (one paid in full via bKash, one with due balance)
  INSERT INTO public.payments (visit_id, patient_id, visit_fee, medicine_charge, discount, total_amount, paid_amount, due_amount, payment_method, notes) VALUES
  (v1, p1, 300, 200, 0, 500, 500, 0, 'bkash', 'Follow-up consultation + 14 days medicine'),
  (v2, p2, 500, 250, 50, 700, 500, 200, 'cash', 'Balance 200 BDT due on next visit');
END $$;
