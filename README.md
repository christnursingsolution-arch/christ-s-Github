# CNS-IMS · Christ Nursing Solution Institutional Management System

One integrated system for learner records, admissions, attendance, assessments, finances and QCTO compliance.
Brand colours: **dark green** `#0B4D2C`, **light green** `#94D3A6`, **gold yellow** `#F2C230` (set in `tailwind.config.js`).

## Technology
React 19 + TypeScript + Vite · Tailwind CSS · Supabase (database, sign-in, file storage) · TanStack Query · React Router.

## Status – Phase 1 (Foundation) ✅
- Login, sign-up and password reset (Supabase Auth)
- Roles: Super Administrator, Administrator, Facilitator, Student, enforced by database security rules (RLS)
- First account created becomes the Super Administrator; others wait until a role is assigned
- Green and gold dashboard with a collapsible sidebar of all 16 modules
- **Student Management**: register, search, filter, edit; automatic student numbers (`CNS2026-0001`);
  photo upload; automatic 8-item document checklist with file uploads
- **Settings**: users & roles, qualifications (incl. KM/PM/WM hours), groups/cohorts
- **Learner portal**: learners see their own file
- Remaining modules show their planned features

## Roadmap
| Phase | Modules |
|---|---|
| 2 | Admissions & Registration, Document Management |
| 3 | Academics, Attendance, Assessments, Facilitators & Staff, Timetables |
| 4 | QCTO Compliance, Practical Training |
| 5 | Financial Management |
| 6 | Graduation, Inventory & Uniforms, Reports, Communication |

## Setting up
1. **Database:** in Supabase open **SQL Editor → New query**, paste the contents of
   `supabase/migrations/20261205000001_foundation.sql`, and click **Run** (once only).
2. **Connection:** copy `.env.example` to `.env` and fill in the Project URL and the anon/public key
   from **Project Settings → API**. Never use the `service_role` key here.
3. **Run locally:** `npm install` then `npm run dev`.
4. **First login:** create an account on the sign-in page. The first account becomes Super Administrator.
