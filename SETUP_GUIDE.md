# Masud Homeo Chamber — Setup & Deployment Guide

Clinic management application built for **Dr. Mazharul Islam Masud** (Bangladesh).

---

## 1. Local Development (Preview Runtime)

This repository includes an Express + Vite + SQLite server (`server.ts`) so the full clinic workflow (authentication, role-based access, database persistence, audit logging, and API validation) runs out of the box without external credentials.

```bash
# 1. Install dependencies
npm install

# 2. Copy environment template
cp .env.example .env.local

# 3. Start development server on http://localhost:3000
npm run dev
```

On the first visit, complete the **Initial Chamber Setup** form to create Dr. Mazharul Islam Masud's doctor account (or configure `DOCTOR_EMAIL` and `DOCTOR_PASSWORD` in `.env.local`).

---

## 2. Supabase Database & Auth Setup (Production PostgreSQL)

1. Go to [supabase.com](https://supabase.com) and create a new project (choose **Singapore `ap-southeast-1`** for lowest latency in Bangladesh).
2. Open **SQL Editor** in your Supabase dashboard:
   - Paste and run `/supabase/migrations/001_initial_schema.sql` to create all 10 tables (`staff_profiles`, `patients`, `visits`, `case_histories`, `remedies`, `prescriptions`, `prescription_items`, `payments`, `settings`, `audit_logs`), auto-code triggers (`HC-0001`, `RX-0001`, `MR-0001`), indexes, and Row Level Security (RLS) policies.
   - Paste and run `/supabase/seed.sql` to insert default chamber settings, 44 homeopathic remedies, and 10 Bangladeshi test patients.
3. In **Authentication -> Users**, create the Doctor user (`dr.masud@...`) and optional Receptionist user, then insert their UUIDs into `public.staff_profiles`:
   ```sql
   INSERT INTO public.staff_profiles (id, email, full_name, role)
   VALUES ('<DOCTOR_AUTH_UUID>', 'doctor@chamber.com', 'Dr. Mazharul Islam Masud', 'doctor');
   ```
4. Copy **Project URL**, **anon public key**, and **service_role key** from **Settings -> API**. Never expose `SUPABASE_SERVICE_ROLE_KEY` to client code.

---

## 3. Environment Variables

Set these variables in `.env.local` (local) or Vercel Project Settings -> Environment Variables (production):

| Variable | Scope | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | Server only | 32+ character random HMAC secret for session & OTP signing |
| `RESEND_API_KEY` | Server only | Resend API key for sending 6-digit email verification codes in production |
| `MAIL_FROM` | Server only | Sender address (e.g. `Masud Homeo Chamber <noreply@yourdomain.com>`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Server only | Alternative standard SMTP server (Gmail App Password, Zoho, Brevo, Hostinger) |
| `DOCTOR_EMAIL` | Server only (optional) | Pre-configures doctor login email |
| `DOCTOR_PASSWORD` | Server only (optional) | Pre-configures doctor login password |
| `NEXT_PUBLIC_SUPABASE_URL` | Client + Server | Supabase Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client + Server | Supabase public anon key (RLS enforced) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only | Admin key (never prefix with `VITE_` or `NEXT_PUBLIC_`) |

---

## 4. Production Build & Market Launch

```bash
# Build frontend + server bundle into dist/
npm run build

# Start production server on port 3000 (requires RESEND_API_KEY or SMTP_* for email verification)
npm start
```

Verify `/api/health` returns `{"ok":true,"service":"masud-homeo-chamber","emailProviderConfigured":true}` and confirm security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`) are active.
