# Security Specification — Masud Homeo Chamber Firestore Rules

## 1. Data Invariants
1. **Doctor Privilege**: Only the bootstrapped primary Doctor (`mdarshadfahim5@gmail.com` with `email_verified == true`) or a verified active `staff_users` document with `role == 'doctor'` can modify chamber settings, remedies, soft-delete patients, write case histories/prescriptions, manage assistant invites, or read audit logs.
2. **Assistant Privilege & Revocation**: An Assistant can ONLY join if `/staff_invites/assistant` exists with `is_active == true` and matching verified Google `email`. Revoking/deactivating `/staff_invites/assistant` immediately revokes all clinic access synchronously.
3. **Zero Unverified Access**: Every authenticated read/write requires `request.auth.token.email_verified == true`.
4. **Relational Integrity**: Every `visits` and `payments` record MUST reference an existing `patients` document (`exists(...)`). Every `case_histories` and `prescriptions` record MUST reference an existing `visits` and `patients` document.
5. **Immutable Audit Trail & Sequences**: `audit_logs` are strictly append-only (`update` and `delete` denied). Patient registration numbers (`HC-*`), prescription numbers (`RX-*`), receipt numbers (`MR-*`), `created_at`, and `created_by` cannot be altered after creation.
6. **Temporal Integrity**: All `created_at` fields on create and `updated_at` fields on create/update must equal `request.time`.

## 2. Dirty Dozen Attack Payloads (All Must Receive `PERMISSION_DENIED`)
1. **Unauthenticated Patient Read**: Unauthenticated `get`/`list` on `/patients` -> Denied.
2. **Unverified Email Spoof**: Signed-in user with `email: 'mdarshadfahim5@gmail.com'` and `email_verified: false` attempting any read/write -> Denied.
3. **Self-Assigned Doctor Role Escalation**: Non-doctor signed-in user creating `/staff_users/{uid}` with `role: 'doctor'` -> Denied.
4. **Unauthorized Assistant Registration**: Random Google user creating `/staff_users/{uid}` with `role: 'receptionist'` when their email is not in `/staff_invites/assistant` -> Denied.
5. **Ghost Field Injection (Shadow Update)**: Clinic staff creating/updating a patient with extra field `isAdmin: true` -> Denied via `keys().hasOnly(...)`.
6. **ID Poisoning**: Creating `/patients/` with 500-character or invalid-character ID (`../../admin`) -> Denied via `isValidId()`.
7. **Orphan Visit Creation**: Creating `/visits/{id}` with a non-existent `patient_id` -> Denied via `exists(...)`.
8. **Assistant Writing Prescription**: Assistant attempting to create or update `/prescriptions/{id}` or `/case_histories/{id}` -> Denied (`isDoctor()` required).
9. **Assistant Soft-Deleting Patient**: Assistant attempting to set `deleted_at` on `/patients/{id}` -> Denied (`isDoctor()` required).
10. **Payment Manipulation**: Assistant attempting to alter `total_amount` or `receipt_no` when collecting a due payment -> Denied via `affectedKeys().hasOnly(...)`.
11. **Timestamp Forgery**: Creating a patient with backdated `created_at` (`!= request.time`) -> Denied.
12. **Audit Log Tampering**: Even the Doctor attempting to `update` or `delete` an `/audit_logs/{id}` entry -> Denied (`false`).
