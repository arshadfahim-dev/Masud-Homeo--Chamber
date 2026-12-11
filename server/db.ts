import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const CLINIC_TIMEZONE = process.env.CLINIC_TIMEZONE?.trim() || 'Asia/Dhaka';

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

function resolveWritableDbPath(): { dbPath: string; isEphemeral: boolean } {
  const customPath = process.env.SQLITE_DB_PATH?.trim();
  if (customPath) {
    const dir = path.dirname(path.resolve(customPath));
    fs.mkdirSync(dir, { recursive: true });
    return { dbPath: path.resolve(customPath), isEphemeral: false };
  }

  const isVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
  if (!isVercel) {
    const localDir = path.resolve(process.cwd(), 'data');
    try {
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      fs.accessSync(localDir, fs.constants.W_OK);
      return { dbPath: path.join(localDir, 'clinic.db'), isEphemeral: false };
    } catch {
      // Fallback to OS temp dir if workspace root is read-only
    }
  }

  const tmpDir = path.join(os.tmpdir(), 'masud-homeo-data');
  if (!fs.existsSync(tmpDir)) {
    fs.mkdirSync(tmpDir, { recursive: true });
  }
  return { dbPath: path.join(tmpDir, 'clinic.db'), isEphemeral: true };
}

const { dbPath, isEphemeral } = resolveWritableDbPath();
export const isEphemeralStorage = isEphemeral;
export const db = new Database(dbPath);

try {
  db.pragma('journal_mode = WAL');
} catch {
  // Ignore if filesystem does not support WAL
}
db.pragma('foreign_keys = ON');

let databaseInitialized = false;

export function initDatabase(): void {
  if (databaseInitialized) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('doctor', 'receptionist')),
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      email_verified INTEGER NOT NULL DEFAULT 1,
      email_verified_at TEXT DEFAULT NULL,
      recovery_key_hash TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_verification_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'email_verify',
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_email_verif_user ON email_verification_codes(user_id);

    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      registration_no TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      age INTEGER,
      gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'other')),
      mobile TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      occupation TEXT NOT NULL DEFAULT '',
      chief_complaint TEXT NOT NULL DEFAULT '',
      deleted_at TEXT DEFAULT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_patients_reg ON patients(registration_no);
    CREATE INDEX IF NOT EXISTS idx_patients_mobile ON patients(mobile);
    CREATE INDEX IF NOT EXISTS idx_patients_name ON patients(name);

    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      visit_date TEXT NOT NULL,
      visit_type TEXT NOT NULL CHECK (visit_type IN ('new', 'follow_up')),
      queue_status TEXT NOT NULL DEFAULT 'waiting' CHECK (queue_status IN ('waiting', 'in_progress', 'done')),
      token_number INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_visits_date_status ON visits(visit_date, queue_status);

    CREATE TABLE IF NOT EXISTS case_histories (
      id TEXT PRIMARY KEY,
      visit_id TEXT NOT NULL UNIQUE REFERENCES visits(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      chief_complaints TEXT NOT NULL DEFAULT '',
      present_illness TEXT NOT NULL DEFAULT '',
      mental_symptoms TEXT NOT NULL DEFAULT '',
      appetite TEXT NOT NULL DEFAULT '',
      thirst TEXT NOT NULL DEFAULT '',
      sweat TEXT NOT NULL DEFAULT '',
      sleep TEXT NOT NULL DEFAULT '',
      thermal_reaction TEXT NOT NULL DEFAULT '',
      bowel_bladder TEXT NOT NULL DEFAULT '',
      past_history TEXT NOT NULL DEFAULT '',
      family_history TEXT NOT NULL DEFAULT '',
      diagnosis TEXT NOT NULL DEFAULT '',
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS remedies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      common_name TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Polychrest',
      available_potencies TEXT NOT NULL DEFAULT '["6C","30C","200C","1M","10M"]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS prescriptions (
      id TEXT PRIMARY KEY,
      prescription_no TEXT NOT NULL UNIQUE,
      visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      diagnosis TEXT NOT NULL DEFAULT '',
      advice TEXT NOT NULL DEFAULT '',
      next_follow_up_date TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS prescription_items (
      id TEXT PRIMARY KEY,
      prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
      remedy_id TEXT REFERENCES remedies(id) ON DELETE SET NULL,
      remedy_name TEXT NOT NULL,
      potency TEXT NOT NULL,
      dose TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      duration TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      receipt_no TEXT NOT NULL UNIQUE,
      visit_id TEXT REFERENCES visits(id) ON DELETE SET NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      visit_fee REAL NOT NULL DEFAULT 0,
      medicine_charge REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      due_amount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bkash', 'nagad')),
      notes TEXT NOT NULL DEFAULT '',
      received_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      id TEXT PRIMARY KEY,
      chamber_name TEXT NOT NULL,
      chamber_name_bn TEXT NOT NULL,
      doctor_name TEXT NOT NULL,
      doctor_name_bn TEXT NOT NULL,
      qualifications TEXT NOT NULL,
      registration_body TEXT NOT NULL,
      chamber_address TEXT NOT NULL,
      chamber_phone TEXT NOT NULL,
      logo_url TEXT NOT NULL DEFAULT '',
      default_visit_fee REAL NOT NULL DEFAULT 500,
      default_follow_up_fee REAL NOT NULL DEFAULT 300,
      default_medicine_charge REAL NOT NULL DEFAULT 200,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_email TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      table_name TEXT NOT NULL,
      record_id TEXT NOT NULL,
      old_data TEXT,
      new_data TEXT,
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Backward-compatible column migrations for existing databases
  const staffCols = db.prepare('PRAGMA table_info(staff_users)').all() as Array<{ name: string }>;
  const hasEmailVerified = staffCols.some((c) => c.name === 'email_verified');
  if (!hasEmailVerified) {
    db.exec(`
      ALTER TABLE staff_users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE staff_users ADD COLUMN email_verified_at TEXT DEFAULT NULL;
    `);
  }
  const hasRecoveryKeyHash = staffCols.some((c) => c.name === 'recovery_key_hash');
  if (!hasRecoveryKeyHash) {
    db.exec(`ALTER TABLE staff_users ADD COLUMN recovery_key_hash TEXT DEFAULT NULL;`);
  }

  seedInitialData();
  databaseInitialized = true;
}

function seedInitialData(): void {
  const settingsCount = db.prepare('SELECT COUNT(*) as count FROM settings').get() as { count: number };
  if (settingsCount.count === 0) {
    db.prepare(`
      INSERT INTO settings (
        id, chamber_name, chamber_name_bn, doctor_name, doctor_name_bn,
        qualifications, registration_body, chamber_address, chamber_phone,
        default_visit_fee, default_follow_up_fee, default_medicine_charge
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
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
    );
  }

  const remedyCount = db.prepare('SELECT COUNT(*) as count FROM remedies').get() as { count: number };
  if (remedyCount.count === 0) {
    const remediesList: Array<[string, string, string]> = [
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

    const insertRemedy = db.prepare(
      'INSERT INTO remedies (id, name, common_name, category) VALUES (?, ?, ?, ?)'
    );
    const seedRemedies = db.transaction(() => {
      for (const [name, common, category] of remediesList) {
        insertRemedy.run(crypto.randomUUID(), name, common, category);
      }
    });
    seedRemedies();
  }
}

export function writeAuditLog(params: {
  actorId?: string | null;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  tableName: string;
  recordId: string;
  oldData?: unknown;
  newData?: unknown;
  ipAddress?: string;
}): void {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_email, actor_role, action, table_name, record_id, old_data, new_data, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    params.actorId ?? null,
    params.actorEmail ?? '',
    params.actorRole ?? '',
    params.action,
    params.tableName,
    params.recordId,
    params.oldData ? JSON.stringify(params.oldData) : null,
    params.newData ? JSON.stringify(params.newData) : null,
    params.ipAddress ?? ''
  );
}
