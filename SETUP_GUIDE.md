# Masud Homeo Chamber — Setup & Vercel Deployment Guide

Clinic management application built for **Dr. Mazharul Islam Masud** (Bangladesh) using **React 19 + Vite + TypeScript + Express + Supabase PostgreSQL + Supabase Google Auth**.

---

## 1. Supabase Database & Migration Setup

1. Go to [supabase.com](https://supabase.com) and create a project (choose **Singapore `ap-southeast-1`** for lowest latency in Bangladesh).
2. Open **SQL Editor** in your Supabase Dashboard and run these three scripts **in order**:
   1. `supabase/migrations/001_initial_schema.sql` — creates core tables, sequences (`HC-`, `RX-`, `MR-`), and triggers.
   2. `supabase/migrations/002_hardened_schema_and_rls.sql` — adds the 11th table (`staff_invites`), enforces single Doctor / single Receptionist / singleton `settings`, adds payment integrity checks, hardens Row Level Security (RLS) across all 11 tables, and installs atomic transactional RPCs.
   3. `supabase/seed.sql` — seeds default chamber settings, 44 homeopathic remedies, and 10 sample patients.
3. Open **Authentication -> Providers -> Google**, enable Google OAuth, and add your local (`http://localhost:3000`) and Vercel (`https://<your-app>.vercel.app`) URLs under **Authentication -> URL Configuration -> Redirect URLs**.
4. Copy **Project URL**, **anon public key**, and **service_role key** from **Settings -> API**.
   - **Never** expose `SUPABASE_SERVICE_ROLE_KEY` in `VITE_*` variables or frontend code.

---

## 2. Environment Variables (Local & Vercel)

Copy `.env.example` to `.env.local` for local development, or configure these in **Vercel Project Settings -> Environment Variables**:

| Variable | Scope | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Client + Server | Supabase Project URL |
| `VITE_SUPABASE_ANON_KEY` | Client + Server | Supabase public anon key |
| `SUPABASE_URL` | Server only | Supabase Project URL (for Express / Vercel `/api/*`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only | Supabase service_role key (never prefix with `VITE_`) |
| `DOCTOR_EMAIL` | Server only | Primary Doctor Gmail (`mdarshadfahim5@gmail.com` by default) |
| `CLINIC_TIMEZONE` | Server only | Defaults to `Asia/Dhaka` |

---

## 3. Role Model (1 Doctor + 1 Assistant)

- **Doctor**: Signs in via Google OAuth using `DOCTOR_EMAIL`; provisioned automatically as `role = 'doctor'` in `public.staff_profiles`. Full access to clinical case histories, prescriptions, reports, CSV exports, JSON backups, chamber settings, and Assistant Gmail authorization.
- **Receptionist (Assistant)**: The Doctor enters the Assistant's Gmail in **Settings -> Assistant Access Management** (stored in `public.staff_invites`). When the Assistant signs in with that Google account, the server verifies the allowlist and provisions `role = 'receptionist'` in `public.staff_profiles`. Any uninvited Google account is rejected with HTTP `403`.

---

## 4. Local Build & Vercel Deployment

```bash
# Install dependencies
npm install

# Type-check & verify build
npm run lint
npm run build

# Start local dev server (port 3000)
npm run dev
```

For **Vercel**, `vercel.json` builds `dist/` via `vite build`, bundles `server/**` with `api/index.ts`, and rewrites `/api/*` requests to the Express serverless handler before serving the SPA fallback.
