# CNS-IMS · Christ Nursing Solution Institutional Management System

One integrated system for learner records, admissions, attendance, assessments, finances and QCTO compliance.
Brand colours, taken from the official logo (`public/logo.png`): **dark green** `#0A4502`, **light green** `#8FD48B`, **gold yellow** `#F9DF06` (set in `tailwind.config.js`).

## Technology
React 19 + TypeScript + Vite · Tailwind CSS · Supabase (database, sign-in, file storage) · TanStack Query · React Router.

## Status – Phase 1 (Foundation) ✅
- Login, sign-up and password reset (Supabase Auth)
- Roles: Management, Administrator, Facilitator, Student, enforced by database security rules (RLS)
- First account created becomes Management; others wait until a role is assigned
- Green and gold dashboard with a collapsible sidebar of all 16 modules
- **Student Management**: register, search, filter, edit; automatic student numbers (`CNS2026-0001`);
  photo upload; automatic 8-item document checklist with file uploads
- **Settings**: users & roles, qualifications (incl. KM/PM/WM hours), groups/cohorts
- **Learner portal**: learners see their own file
- Remaining modules show their planned features

## Status – Phase 2 (Admissions & Documents) ✅
- **Public online application form** at `/cnsregistrationform` (old `/apply` link still works) (share the link on WhatsApp / Facebook); optional document uploads
- Automatic application reference numbers (`APP2026-0001`)
- **Admissions**: review, approve or mark not successful, internal notes, duplicate-ID warnings
- **One-click enrolment**: approved applicant → learner file with student number, checklist and group
- QCTO learner details: nationality, home language, population group, disability, employment status
- **Document Management**: institution-wide outstanding documents; configurable document types

## Registration fees ✅
- Registration fee, full tuition fee and monthly fee per course (Settings → Courses & fees; migrations 006 and 008)
- Banking details and payment instructions (Settings → Institution & banking), shown on the online form
- Applicants must attach **all documents**, including **proof of payment**, before the form submits
- Payments ledger: record EFT / cash / card payments against applications and learner files
- Optional rule (on by default): no enrolment until the registration fee is paid in full
- Next: PayFast online payments once the merchant account is approved

## Phase 3a – Academics & Attendance ✅
- **Academic Management**: KM / PM / WM modules per qualification with hours, credits and study units / topics
- **Facilitator allocation** per group and module; facilitators only see and record their own groups
- **Attendance registers** per class session: present / late / absent / excused, arrival and departure times
- Hours calculated automatically; learner totals towards KM, PM, WM and total notional hours
- Topics covered and content notes recorded per session as delivery evidence
- Hours report per group with attendance %, flagged below the minimum (default 80%)

## Roadmap
| Phase | Modules |
|---|---|
| 2 | ✅ Admissions & Registration, Document Management |
| 3 | ✅ Academics & Attendance, ✅ Assessments ✅ Facilitators & Staff, ✅ Timetables, ✅ Practical Training |
| 4 | ✅ QCTO Compliance (accreditation & documents) · next: learner progress & PoE, staff registrations, Practical Training |
| 5 | Financial Management |
| 6 | Graduation, Inventory & Uniforms, Reports, Communication, Learner portal extras, **Staff portal** (own login, messages with the office, upload their work) |

## Automatic application emails ✅
Edge Function `supabase/functions/application-email` emails applicants when they apply and whenever their
status changes (under review, approved, not successful, enrolled with student number). Uses Brevo.
Never sends the same status twice; every email is logged on the application.
Secrets: `BREVO_API_KEY`, `EMAIL_FROM` (verified sender), optional `EMAIL_FROM_NAME`, `SITE_URL`.
Deploy with **JWT verification turned off** (the public form calls it).
The "received" email repeats the applicant's details and documents for confirmation. Every email has a
**Track my application** link to `/applicationstatus` (migration 007; applicants can also look up with
reference number + ID number).

## Tuition payment plans ✅ (migration 009)
Each learner gets a plan on their file: full tuition or monthly. Monthly payments open on the 25th and are due by
the 7th of the next month; a month not paid in full by then gets a 33% penalty automatically (days and % in
Settings → Institution & banking). Tuition payments are applied to the oldest month first. Financial Management
lists all accounts and learners in arrears; learners see their own schedule in their portal.

## Invoices ✅ (migration 010)
Learner file → Invoices → Create invoice: builds an invoice (INV2026-0001) from the tuition schedule —
fees and late fees due so far, less payments — and saves it permanently. Print / save as PDF from the invoice
page; every print is counted. Invoices cannot be edited or deleted, only cancelled (super admin, with a reason).
All invoices are listed under Financial Management → Invoices; learners see their own in the portal.

## Approval, onboarding & reminders ✅ (migration 011)
- Approve: choose the class; the applicant is emailed congratulations, class, orientation, start date,
  times, venue, compulsory uniform, course information and the documents to sign (with download links).
- Not successful: a reason is required and is included in the email and on the status page.
- Applicants upload signed copies on their status page; due N business days (default 5) before classes start.
- Daily reminders: deploy `supabase/cron/daily_reminders.sql` (pg_cron) with the `REMINDER_SECRET` secret.
- Optional SMS through Brevo: set the `SMS_SENDER` secret (needs Brevo SMS credits). See **Communication (SMS)** below.
- Settings → Classes & intakes (joining details) and Settings → New students (documents, uniform, deadline).

## Payment reminders ✅ (migration 012)

- Since 21 Dec 2026: reminders go out **only on the 25th and the 7th** (the 23rd reminder was removed).

- The same daily 08:00 job also emails (and SMSes, if SMS is on) learners on a payment plan whose month is **not fully paid in the system**:
  - on the **25th** – "your monthly payment is now due";
  - on the **7th** – "today is the last day to pay; the late fee applies from tomorrow".
- Each reminder shows the amount for the month, any overdue amount from earlier months (with penalties), the bank details and the student number as reference.
- Learners who have paid, and learners who are withdrawn or completed, get nothing. A learner never gets more than one payment reminder a day.
- Switch it on or off in **Settings → Institution & banking → Monthly tuition payments**. Reminders sent show under **Tuition fees** on the learner file.

## QCTO Compliance – accreditation & documents ✅ (migration 013)

- **QCTO Compliance** page (administrators): overall readiness %, and counts of items in order, expiring, expired and missing.
- **Institution accreditation**: accreditation body, type, number, dates and the accreditation letter (prefilled from letter 03-QCTO/AC-TTC200726131716, valid 17 Jul 2026 – 16 Jul 2031).
- **Accredited courses**: the 4 accredited occupational certificates are linked to the matching course under Courses & fees (or added), with number, dates, capacity and site. A course without its own letter uses the main accreditation letter.
- **Compliance documents** checklist: 30 typical QCTO documents (legal & tax, premises, health & safety, policies, teaching & learning, quarterly learner data submission), each with upload, issue date, expiry / review date and a red / amber / green status. Add your own, or remove any (super admin).
- **Print checklist** for site visits.
- **Automatic email to the office** (contact email) when something reaches the warning days (default 60), 30 days, 7 days, the expiry day, and every Monday while expired – sent by the daily 08:00 job.
- Files are kept in the private `compliance-files` storage bucket.

## Assessment Management ✅ (migration 014)

- Assessments per class and module: formative (class test / assignment), summative, practical and workplace tasks, with total marks and a pass mark (default set under Settings → Institution & banking).
- **Mark sheet** per assessment: Marked / Absent / Exempt, marks, feedback; percentage and **Competent / Not yet competent** worked out by the database (absent = not yet competent). Class average and counts.
- **Re-assessment** (2nd and 3rd attempt) with only the learners who were not yet competent.
- **Publish results**: learners only see results once published, on their learner file.
- **Internal moderation**: an administrator signs off with notes; a moderated mark sheet is locked for facilitators.
- Facilitators only see and mark assessments for classes they teach. Results show on the learner file grouped by module. Print any mark sheet.

## Facilitator & Staff ✅ (migrations 015 and 016)

- **Staff register** (list): facilitators, assessors, moderators and office staff, with or without a CNS-IMS login; standard roles plus your own (e.g. Receptionist, Driver).
- **Registrations**: professional (e.g. SANC), assessor and moderator numbers with expiry dates; **staff documents** (CV, ID, certificates, contract, police clearance …) with expiry dates. Expiries are included in the daily compliance email to the office.
- **Teaching load** for staff with a login: classes, module allocations, registers taken, hours facilitated, assessments.
- **Daily staff register**: worked / absent / leave / sick, time in and out, break, hours (calculated) and what they covered. "Fill from class registers" copies facilitators' times and topics from the attendance registers of that day. Monthly work register on each staff file.
- **Pay & payslips** (Management only): rate per hour or monthly salary, tax number, bank details, UIF (1%, max R177.12). Create a monthly payslip from the register hours, add earnings (bonus, travel …) and deductions (PAYE, advances …), print / save as PDF, then **Mark as paid & email** – the staff member receives the payslip by email. Paid payslips can't be changed.

## Timetable Management ✅ (migrations 018 and 019)

- Weekly periods per class: day(s), start / end time, module, facilitator, venue, from / until dates (default: the class's start and end dates). Add the same period to several days at once.
- **Clash check** in the database: the same class, facilitator or venue can't be booked at overlapping times on the same day (for overlapping date ranges).
- View **by class, by facilitator or by venue**, for any week; periods not running that week are greyed out. Print.
- **Take register** on today's periods opens the attendance register prefilled with class, module, times and venue.
- **Week or month** layout: the monthly calendar shows every class period and event; click a date to open that week.
- **One-off events** (migration 019) for one class or all classes: event, assessment, practical, or **No class** (e.g. a public holiday), which crosses out the classes that day.
- **Send timetable**: email a class's weekly or monthly timetable (with an optional message) to its learners and / or facilitators. Logged in the email log.
- Facilitators see their own timetable; learners see their class timetable and upcoming events on their learner file.

## Practical Training ✅ (migration 020)

- **Workplaces**: clinics, old-age homes, hospices … with contact person, QCTO workplace approval number, capacity and the signed agreement (MOU) with its expiry date. Expiring agreements are included in the daily compliance email.
- **Placements**: place one learner or a whole class at a workplace, for a PM or WM module, with the workplace supervisor / mentor, our facilitator / assessor, dates and hours required (defaults to the module's hours).
- **Logbook**: learners add their own entries in their portal (date, hours, what they did, a photo of the signed page as evidence). Facilitators of the learner and administrators **approve** or **send back** entries; only approved hours count. Approved entries are locked for learners.
- **To approve** tab with all waiting entries; progress bars per placement; printable logbook with signature lines for the learner, supervisor and assessor.

## PayFast online payments ✅ (migration 021)

- **Applicants** pay the registration fee online on the application status page (and straight after submitting the form); the proof-of-payment upload becomes optional.
- **Learners** pay tuition online in their portal: the amount due now, everything outstanding, or another amount.
- PayFast notifies the email function (`?payfast=itn`); the notification is checked (signature, merchant, amount, and confirmed with PayFast) before the payment is recorded automatically under **Payments** (method PayFast, PayFast reference, fee in the notes). Repeated notifications are ignored.
- **Financial Management → Online payments (PayFast)** lists every online payment, and optionally unpaid / cancelled attempts.
- Switch on in **System Settings → Online payments with PayFast**. Without PayFast secrets the PayFast **sandbox** (test, no real money) is used. For real payments add the Edge Function secrets `PAYFAST_MODE=live`, `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY` and `PAYFAST_PASSPHRASE` (set the same passphrase in PayFast → Settings → Integration).

## Staff portal ✅ (migration 022)
- New login role **Staff member**: staff sign in and land on **My Staff Portal** (facilitators and admins see it in the menu too).
- **Messages** between each staff member and management (with attachments and an optional email notice); management uses **Staff Inbox**, with unread counts in the menu and "Message all staff".
- **My work**: staff upload lesson plans, marked scripts, registers, reports and PoE evidence; management marks it *Reviewed* or *Needs changes* with a comment.
- Staff also see their teaching timetable, their register, paid payslips and their own documents.
- Give access on the staff file (Facilitator & Staff → staff member → **Staff portal** card): choose their login, then **Link and give access**.
- Files are kept in the private bucket `staff-files`. Redeploy the `Application-email` function for the email notices.

## Public website ✅ (migration 023)
- A public website run from the system: **Website** in the menu (admins).
- **Home page & contact**: main heading, background picture, about us, "why choose us", phone, WhatsApp, email, address, Google Maps and social links.
- **Courses**: picture, description, requirements, duration, next intake and fees. Link a course to a qualification and its "Apply" button opens the application form with that course chosen.
- **Adverts & news**: specials, news and events, with optional "show from / until" dates and a button (e.g. to the application form).
- **Enquiries**: the website's "Send us an enquiry" form; phone, WhatsApp or email the person and mark them contacted. New enquiries show as a number in the menu.
- Switch it on with "Show the website to visitors". Then visitors who open the main web address see the website; staff and learners click **Login**. Before that, admins can preview it at `/home`.
- Pictures go in the public bucket `website` and are made smaller automatically.
- **Migration 024** gives the website the Christ Nursing Solutions design: a contact bar, a highlights strip, programme tabs, "How to apply" steps, fees, prospectus and guide PDFs, FAQ, learner reviews and detailed programme pages (SAQA ID, accreditation, what you will learn, modules, fees). It also fills in the design's content wherever nothing has been entered yet. The design's photos are in `public/site/`.
- **Migration 025** adds a photo gallery at the bottom of the website. Manage it under **Website → Photos**: add several photos at once, add captions, change the order, or hide photos. It starts with two graduation photos.
- **Migration 026** adds three more photos to the gallery. **Migration 027** adds a website layout chooser under **Website → Home page & contact → Website layout**: Classic, Big photo or Light & fresh. "Preview" opens the website with that layout in a new tab; "Use this layout" switches the live website.
- **Migration 028** adds a slideshow at the top of the home page. Under **Website → Home page & contact**, add "Slideshow photos" below the main picture; they fade one after the other (choose 3–15 seconds per photo). It starts with three of the design's photos.

## Setting up
1. **Database:** in Supabase open **SQL Editor → New query**, paste the contents of each file in
   `supabase/migrations/` **in date order**, and click **Run** — once per file, never twice.
2. **Connection:** copy `.env.example` to `.env` and fill in the Project URL and the anon/public key
   from **Project Settings → API**. Never use the `service_role` key here.
3. **Run locally:** `npm install` then `npm run dev`.
4. **First login:** create an account on the sign-in page. The first account becomes Management.

## Communication (SMS) ✅ (migration 029)
- **Communication** in the menu (admins). SMS go through Brevo, the same account as the emails.
- **Send an SMS**: to a class, all active learners, applicants (new / under review / approved), all active staff,
  or learners chosen one by one. Untick anyone who should not get it. `{name}` puts in each person's first name.
  The institution name is put at the start of every SMS; the page shows how many SMS credits it will use.
- **Sent SMS**: every SMS sent from the page and who got it (or why not), plus the automatic SMS.
- **Automatic SMS**: switch application updates, document reminders and payment reminders by SMS on or off,
  and add a line at the end of your SMS (e.g. a WhatsApp number).
- Switch SMS on: buy SMS credits in Brevo, add the `SMS_SENDER` secret (max 11 letters, e.g. `CNSAcademy`)
  and redeploy the `Application-email` function. The page shows the credits left.

## Provisionally accepted applications ✅ (migration 030)
- On an application, **Provisionally accept** asks for the reason (optional), **what is still needed**
  (one item per line, required) and an optional due date.
- The applicant is emailed (and SMSed, if SMS is on) with the list and a link to their tracking page.
- The tracking page shows the "Provisionally accepted" step and the list, and the applicant can **upload the
  missing documents there** (PDF or photo, up to 15 files). The office sees them under "Documents uploaded".
- Change the list later with "Change the list and email the applicant again".
- When everything is in, choose the class and click **Approve** (the usual next step), or **Not successful**.
- Admissions has a **Provisional** tab. Redeploy the `Application-email` function for the new email.


## History: who printed or downloaded what ✅ (migration 031)
- **History** in the menu (admins): every print and download, with who did it and when.
- Recorded: invoices, payslips, timetables, mark sheets, logbooks and the QCTO checklist when printed or saved
  as PDF (the Print button, Ctrl+P and "Save as PDF" all count), and learner, applicant, staff, QCTO and
  practical-training documents when opened or downloaded. Printing or downloading the History is recorded too.
- Filter by period, person, what happened, type or search (e.g. an invoice number). "Who did what" adds it up
  per person, e.g. "3 invoices printed". **Download for Excel** (CSV) or **Print**.
- Entries can't be changed or deleted by anyone. Payslip entries are visible to Management only.
- On an invoice, "Printed N×" links to that invoice's history.

## Student cards and the gate ✅ (migration 032)

- **Every learner has a student card**: logo, company name, photograph, name, student number, programme, class, valid-until date and a QR code. Open a learner file → **Student card** to print it (A4 to cut out and laminate, or a PVC card printer) or download it as pictures. **Learners → Print class cards** prints a whole class at once.
- **QR code** = a link `https://<your site>/card/<secret number>` (never the ID number). Any phone camera can scan it:
  - anyone sees only whether the card is valid, the name, student number and programme;
  - signed-in staff also see the photo and fees (overdue and outstanding);
  - administrators also get **Open learner file**.
- **Gate** (menu, for administrators and the *staff* role, e.g. a security guard): a phone or tablet camera scans cards one after another and shows a big green ALLOWED or red NOT ALLOWED, the face and the fees. You can also type a student number. Every scan is recorded with who scanned it. No special hardware is needed.
- **NOT ALLOWED** when the learner is not *active*, the card has expired, or it is an old card. **Card lost?** → *Make a new card*: the old card stops working straight away.
- **Settings → Gate: refuse entry when fees are overdue** (off by default: the learner is let in and the guard sees a warning).
- Valid until = the date set on the card page, otherwise the end date of the learner's class.
- Printing and downloading cards are recorded in the History.
- POPIA: learners' photos are personal information; make sure the registration form's consent covers a photo on the student card.

## Credits and entry requirement per qualification ✅ (migration 033)

- **Settings → Courses & fees → Edit**: type the credits for Knowledge (KM), Practical skill (PM) and Work experience (WM) modules. The hours are worked out (1 credit = 10 notional hours) and the total credits and total notional hours are added up. No migration is needed for this part.
- **Academic Management → modules**: typing a module's credits fills in its notional hours (credits × 10); each KM/PM/WM section shows its credits next to the hours.
- **Course totals**: the full tuition and the monthly option total (monthly fee × months) are shown both excluding and including the registration fee – on the course form and the course list (for the office). The application form and email show the full fee and monthly fee once, excluding the registration fee.
- **Entry requirement** (migration 033): typed by the office (or picked from suggestions). Shown on the course list, on the application form when the course is chosen, and in the "application received" email.

## CPD-accredited skills programmes and accreditation numbers ✅ (migration 034)

- **Settings → Courses & fees → Type of course**: *QCTO occupational qualification* (SAQA ID, QCTO code, NQF level, KM/PM/WM credits) or *CPD-accredited skills programme* (theory and practical only – no codes, credits, hours or KM/PM/WM modules: CPD accredited by, CPD points and duration).
- **Learning mode on the application form**: occupational (QCTO) qualifications are face-to-face only (no choice shown); only CPD skills programmes let the applicant choose online, face-to-face or blended.
- **Accreditation number** on every course (QCTO or CPD). It is the same number as on the QCTO Compliance page.
- For CPD courses: Academic Management shows **Theory** and **Practical** sections (each part with its topics, no codes, credits or hours); registers, timetables and assessments label them Theory / Practical; learner files and the hours report show attendance only (no hours); the application form, emails and the website course (when filled in from the course) say "CPD-accredited skills programme".

## Birthday wishes ✅ (migration 035)

- **Every morning at 08:00** (the daily reminder job, `supabase/cron/daily_reminders.sql`): learners (pending or active) whose birthday it is get a "Happy birthday" email – and an SMS if switched on. Staff too, if switched on. The office email (Institution settings → contact email) gets a list of today's birthdays.
- **Birthdays card** on the Dashboard (administrators, facilitators) and on My Staff Portal (all staff): today's birthdays highlighted, then the next 30 days. Only names, the day and the class / job title are shown.
- The learner file shows "🎂 Birthday today"; learners see a birthday greeting on their portal.
- Date of birth: from the learner file / staff file (staff now have a **Date of birth** field), or read from a South African ID number. 29 February birthdays are celebrated on 28 February in other years.
- **Settings → Institution & banking → Birthday wishes**: on/off, also staff, also SMS (uses SMS credits, off by default), and your own message (`{name}` = first name).

## Two courses, deregistration, deletion and payment approval ✅ (migration 036)

**Management security code.** Management sets it on the **Approvals** page (at least 6 characters; changing it needs the current code). Management types it every time they approve, reject, deregister, delete or record a payment. Five wrong tries lock it for 15 minutes. It is stored scrambled (hashed) and nobody can read it from the app. *Forgotten code:* run `delete from public.management_key;` in the Supabase SQL editor, then set a new one.

**Two courses at a time.** A learner keeps one learner file (one ID number). When an applicant who is already a learner is enrolled:
- still attending (attendance in the last 30 days, newly enrolled, or the class has not started) → the new course is added as **Course 2**. At most two courses at a time.
- stopped attending without being deregistered → enrolment is refused: they must be **deregistered** first.
- deregistered or finished before → the new course becomes their current course; the old one is kept under "Earlier" on the learner file.
Second-course learners appear on that class's register, marksheets, class cards and class SMS.

**Deregister / delete.** On the learner file: **Courses → Deregister**, or the bin button to delete. An administrator gives a reason; it goes to management on the **Approvals** page (nothing changes until approved). If management is away and gave the admin the security code, the admin can type it to do it at once (the log shows "admin used the management security code"). Nobody can change a learner's status to Withdrawn or delete a learner directly any more.

**Payments.** Recording a payment needs a **proof of payment (POP)** file (PDF or picture, max 5 MB) from administrators. It waits on the **Approvals** page and only counts (balance, registration fee, statements) once management approves with the security code. Management can view the POP, approve, or reject with a reason. Deleting a payment needs the security code and a reason, and a copy is kept. PayFast payments are confirmed by PayFast and are still recorded automatically.

## Registrations approved by Management, login emails ✅ (migration 037, email function)

- **Sign-up** (sign-in page → Create an account) now asks "I am joining as" (staff member / learner) and a cellphone number. The account then **waits for Management**: the person sees "Waiting for Management to approve your registration".
- **Settings → Users & roles → Waiting for approval**: Management clicks **Approve**, chooses the access (Staff member, Facilitator, Administrator, Management or Learner), links the person to their staff file or learner file (a new staff file is made if there is none), and types the management security code. The person gets an email: approved, their login (email), access and the login page link. **Reject** needs a reason; the person sees it when they sign in.
- **Send login details** (Users & roles, and the staff file → Staff portal card): emails the person their login details with a button to choose a new password. Use it when someone forgot their password. Administrators may send it too.
- **Staff file without a login**: Management clicks **Create login and email it**, chooses the access and types the security code. The staff member gets an email with a "Choose my password" button.
- **Forgot password?** on the sign-in page now sends the academy's own email (through the email function) with a link to `/set-password`, where the person chooses a new password.
- **Password links** go straight to `https://YOUR-SITE/set-password`. The one-time code is only used when the person clicks **Save password**, so links still work after email scanners (Gmail, Outlook) open them. This needs the Edge Function secret **`SITE_URL`** = your CNS-IMS address (e.g. `https://cns-ims.vercel.app`). Without `SITE_URL`, "Forgot password?" falls back to Supabase's own email, which needs Authentication → URL Configuration → Site URL set to your address and `https://YOUR-SITE/set-password` added under Redirect URLs.

## What Administrators cannot see ✅ (migration 038)

Only **Management** can:
- open **System Settings** (users & roles, institution & banking, courses & fees, classes & intakes, document types, new-student documents), change the **automatic SMS** settings and the **provider accreditation** details. Administrators can still use courses and classes in their work, but must ask Management for changes.
- open **History** (activity log).
- open **Facilitator & Staff** (staff files, documents, staff register, pay) and the **Staff Inbox**, or SMS all staff. Every staff member still sees their own record on My Staff Portal.
- see the academy's **money totals** on Financial Management (total outstanding, overdue, penalties), the list of all payments received, and PayFast takings. Administrators see each learner's account: what they paid and what they still owe, the arrears list and invoices.

These limits are enforced by the database, not only hidden in the menu.

### More Management-only pages (migration 039, email function)

- **Website**, **Communication (SMS)** and **QCTO Compliance** are now Management only (menu, pages, database and the email function's SMS sending).
- **Academic Management** is for Management and Administrators only; Facilitators no longer see it (they still record topics on the class register).
- Cleaners and other support staff use the **Staff** role: they get **My Staff Portal** (messages, work, own register, payslips, documents) and the **Gate**.

### Administrators lose more pages (migration 040)

- **Assessment Management** is for Management and Facilitators only. Administrators can still see results on the learner file, but cannot create, mark or moderate assessments. Only Management moderates.
- **Financial Management**, **Graduation**, **Inventory** and **Approvals** are Management only. Administrators still see each learner's payments and outstanding balance on the learner file, and still send payments with a POP for approval.
- **Uniforms** is a separate item that Administrators keep.
- **Payslips** are made by Management only. Staff (including administrators) receive theirs in **My Staff Portal** and by email.

### Uniforms (migration 041)

- New **Uniforms** page for Management and Administrators: take orders (learner, item, size, quantity), mark them **ready** and **collected**, and see a **Sizes to order** count for the supplier.
- **Management** sets the items, sizes and prices (Items & prices tab). Administrators only see the price list.
- The order price is added to what the learner owes. Record uniform payments under **Payments** with type **Uniform** (POP and Management approval as usual).
- Uniform orders appear on the learner file, on invoices, and in the learner's own portal.
- Administrators can cancel an order (with a reason) only while it is still "Ordered"; only Management can undo a collection or re-open a cancelled order.

### Uniform orders paid first, with pictures and tracking (migration 042, email function)

- The uniforms from the order forms are added with their pictures:
  - **Social Auxiliary Worker golf shirt** (pink or green, XS–XXXL): Social Auxiliary Worker learners only. Management must set its price and tick "Available to order".
  - **Female scrubs** and **Male scrubs** (R650, name + emblem): every course except Social Auxiliary Worker.
  - **Female jacket** and **Male jacket** (R450 for XS–XL, R550 for XXL–XXXL, name): every course.
- The order form shows the learner's name, surname, course, contact details and date, the uniform pictures, colour, size circles, the name to put on the uniform, the price and "No refunds or exchanges".
- **Payment first:** an order can only be captured with its payment and POP. It waits as "Awaiting payment approval" until Management approves the payment (Approvals), then becomes "Ordered". A rejected payment cancels the order.
- The learner is **emailed** when the order is captured, when the payment is approved or rejected, when it is ready and if it is cancelled. The email has a **Track my uniform order** link (`/uniform/<code>`); learners also see the progress in their portal.
- Management can add more uniforms with pictures (one per colour), prices for bigger sizes, and which courses may order them.
- Redeploy the **Application-email** function after this change.

### Manager on site or not, and History by category (migration 043)

- Wherever an administrator needs Management (payments, uniform orders, deregistering or deleting a learner), the form asks **"Is a manager on site?"**:
  - **No – manager is not here:** it is sent to Management, who approve it on their **Approvals** page. The administrator can carry on working.
  - **Yes – manager is here:** the manager types their security code and it is done straight away.
  - Management always type their own code.
- **History** (Management only) now records everything that is done, not only prints and downloads, in categories: **Uniforms**, **Payments & payment approvals**, **Applications & admissions**, **Learner registrations**, **Deregistrations & deletions**, **Staff & learner registration approvals**, and **Prints & downloads**. Each entry shows who did it, when, and whether a manager was on site (code typed) or it was sent for approval.

## Confirmation of enrolment letter and student numbers (migration 044)

- New student numbers look like `SN988000` – a random, unique number (never in counting order). Existing learners keep their numbers.
- Every learner gets a private letter link: `/letter/<token>`. It shows the official *Confirmation of Enrolment* (student number, name, ID number, course, NQF level, SAQA ID, accreditation number, duration, commencement date) and can be printed or saved as a PDF.
- The "approved" email no longer says congratulations. The **enrolled** email is the congratulations email, with the student number and a "View my confirmation letter" button.
- Settings → Institution → *Confirmation of enrolment letter*: contact name, signatory, website, and the stamp/signature picture (uploaded there, not stored in the code).
- Staff open the letter from the learner's file ("Enrolment letter"); learners open it from My Profile.

## Management approval everywhere and notifications (migration 045)

- These now need Management, like payments and uniform orders:
  - approving and provisionally accepting an application;
  - enrolling an applicant;
  - cancelling a paid uniform order;
  - cancelling an invoice.
- The administrator chooses **"Is a manager on site?"**:
  - **Yes:** the manager types the security code and it is done at once.
  - **No:** it is sent to Management's **Approvals** page and the admin carries on working.
- The database itself blocks these actions without approval, so they cannot be skipped.
- **Notification bell** (top right of every screen), with a red count of unread notices that also shows in the browser tab:
  - Management is told about every request waiting for them, new portal registrations and new applications.
  - The administrator who asked is told when Management approves, rejects or cancels.
  - A notice is closed for everyone once the request is handled. Clicking a notice opens the right page.

## Who answered it, and learner details on approvals (migration 046)

- Every request on the **Approvals** page shows the details of the learner or applicant it is about:
  - name, student number or reference, ID number and date of birth;
  - course and class;
  - phone and email;
  - status, application date and registration fee.

  There is also a link to the full file.
- **Admissions** shows "Answered by … · date" on every application, "Not answered yet" for new ones, and "Waiting for Management" when it has been sent for approval.
- **Website → Enquiries** shows who answered each enquiry and when.
- When one person answers a new application or enquiry, its bell notice closes for everyone, so the same one is not answered twice.

## Approved once, then the admin carries on; decision history; documents and POP (migration 047)

- Once Management (or a manager on site with the code) has approved a step for an application, for example a provisional acceptance, the administrator can do the next steps for that application (approve, enrol) without sending another request. The application page says "Management approved this application".
- If Management declines a request, nothing changes and the application stays blocked.
- **Approvals → History – approved and declined** lists every decision, newest first. It can be filtered by type (applications, payments, uniforms, invoices, deregister/delete) and outcome, and searched. Each entry shows who asked, who decided, when and the note.
- Every request waiting for a decision shows:
  - the learner's or applicant's details;
  - for applications: the documents the applicant uploaded, with buttons to open them, plus a warning about any that are missing;
  - the registration fee payments with their POP;
  - for payments: a preview of the proof of payment.

## No second request (migration 048)

- An application that Management already approved is never sent to Management again. This covers applications that are provisionally accepted or approved, and applications Management approved a request for. The admin's next step (approve, enrol) happens at once, even if "Send to Management" is chosen. The History records "Management already approved this application".
- The same payment (same learner, type, amount, date and reference) cannot be sent twice. The admin is told it is already waiting or already approved. A genuine second payment needs its own reference.
- The same uniform order cannot be captured twice while its payment waits for approval.

## Messages – chat between admins and Management (migration 049)

- **Messages** in the menu, for administrators and Management: private one-to-one chat.
- Every Management login has its own conversations. Only the two people in a conversation can see it.
- New messages appear live. There is a red count in the menu and a bell notice "New message from …". Sent messages show ✓, and ✓✓ once read.
- Messages cannot be edited or deleted; they are kept as a record.

### Documents and pictures in Messages (database update 050)
Run `supabase/migrations/20261207000050_chat_attachments.sql` after 049.
- In a chat, use the **Add file**, **Add picture** or **Add link** buttons above the message box to attach a picture, PDF, Word, Excel, PowerPoint, text or CSV file (up to 10 MB). You can also paste a screenshot straight into the message box.
- Pictures show in the chat; click one to open it full size. Documents show as a card; click it to open the file in a new tab.
- Web links typed in a message (https://… or www.…) can be clicked.
- Files are kept private in the `chat-files` storage bucket. Only the sender and the receiver can open them, and each link works for one hour (it renews when the chat is opened again).

### My links on the Dashboard (database update 051)
Run `supabase/migrations/20261207000051_my_links.sql`.
- Dashboard → **My links** → **Add link**: give it a name and paste the web address (or a CNS-IMS page address).
- Each person's links are private to them and are saved in the database, so they show on any computer or phone.
- Use the pencil to change a link and the bin to remove it.

### Inventory and Stock desk (database update 052)
Run `supabase/migrations/20261207000052_inventory.sql` after 051.
- **Inventory** (Management only): learning materials, equipment, consumables and uniform stock, per store. Add items (**New item**), bring stock in (**More → Stock in**), move it between stores, do a stock-take, write off stock, approve charges for lost or damaged items, and see the full history and stock value.
- **Stores**: the Main store is open. The Second store is set up but "not open yet". When it opens, go to Inventory → Stores → Edit and tick **Open**.
- **Stock desk** (administrators): hand out items to learners or staff, take them back, report lost or damaged items, and record consumables used. Administrators do not see prices, stock value or settings.
- **Learner file → Books & equipment**: what the learner received, what they still have to return, and any charges.
- **Lost or damaged by a learner**: the administrator ticks "Charge the learner". Management approves the amount (with the security code) under Inventory → Charges. It is then added to the learner's next invoice. Payments for it are captured with the type **Other**.
- **Equipment with asset numbers** (e.g. BP-001): each one is tracked; damaged ones go to "Being repaired" and come back with **Each one → Back from repair**.
- **Low stock**: set "Warn me when stock is at or below" on an item. Management gets a bell notice when stock drops to that level.
- **Uniform stock**: link a stock item to a uniform item (and size). When a uniform order is marked collected, it comes off the stock.
- Stock-takes and write-offs need the management security code.

### Reports & Analytics
No database update needed. Open **Reports & Analytics** in the menu (administrators and Management).
- Choose the period at the top: this month, last 3 months, this year, last 12 months or all time.
- **Summary**: current and new learners, applications and how many enrolled, attendance rate and pass rate.
- **Learners**: new learners per month, per course and by status.
- **Admissions**: applications per month, by status, per course, and how applicants heard about you.
- **Attendance**: attendance rate per month and per group, and learners below 80%.
- **Assessment results**: pass rate per module, and learners with "not yet competent" results.
- **Finance (Management only)**: money received per month and by type, tuition outstanding, and learners in arrears.
- Every chart has **Table** (see the numbers) and **Excel** (download) buttons. **Print / save as PDF** prints the whole report.

### More reports and the monthly email to Management

- **Reports & Analytics** now also shows **Practical training** (approved logbook hours per month, each learner's progress towards their required hours, and logbook entries still waiting for approval) and **Uniform sales** (sales per month, per item, items per size, and orders by status).
- Use the **Report** list at the top to open **one report on its own**, for example *Attendance* or *Finance*. "Print / save as PDF" then prints only that report. The link (for example `/reports?show=attendance`) can be bookmarked.
- **Monthly email:** on the 1st of each month, everyone with Management access gets last month's summary by email: learners, applications, attendance, pass rate, practical hours, money received, uniform sales, arrears and low stock. Management can also click **Email last month's report** on the Reports page.
  1. Redeploy the **Application-email** Edge Function (paste the new `supabase/functions/application-email/index.ts`).
  2. Open `supabase/cron/monthly_report.sql`, replace `YOUR-REMINDER-SECRET` with the same text as your `REMINDER_SECRET` secret, and run it once in the Supabase SQL Editor. Do not save the secret in GitHub.

### Import existing learners and their past payments (update 053)

Run `supabase/migrations/20261208000053_learner_import.sql` once in the Supabase SQL Editor.

**Student Management → Import from spreadsheet** (administrators):

1. **Learners.** In Google Drive open the list and choose *File → Download → Microsoft Excel (.xlsx)* (or CSV), then choose that file. A preview shows each row with **OK** or what is wrong; rows with problems are left out. Common headings (Name, Surname, ID, Cell, Email, Course, Group, Date registered, Status, Fee plan, Monthly fee, Months, First payment month…) are recognised. *Download template* gives the full list.
   - **Nobody is emailed, sent an SMS or notified** when they are added, and **no portal login** is made. Portal access can be given later from each learner's file.
   - A learner already in the system (same ID number or student number, or the same name when neither is given) is skipped, so importing twice is safe. Old student numbers are kept.
   - After the import they are like every other learner: active and pending learners get the monthly payment reminders and birthday wishes, and appear in reports.
2. **Payments they already made** (Management, with the security code). One row per payment: student number or ID number, payment date, amount, and optionally type, method and reference. Payments go straight onto the accounts. A payment already on the account is skipped. **Import the payments on the same day as the learners**, before the 08:00 reminder run, so nobody is reminded about months they already paid.

### Bursaries / sponsors (update 054)

Run `supabase/migrations/20261208000054_bursaries.sql` once in the Supabase SQL Editor.

- **Online application:** a new section *How will your studies be paid?* The applicant chooses "I have a bursary or sponsor", gives the sponsor's name, contact person, phone, email, reference number, what the bursary pays for and the amount, and uploads up to 6 bursary documents (PDF or photo). If the sponsor pays the registration fee, the proof of payment is not required.
- **Staff:** a *Bursary / sponsor* box on the application and on the learner's file shows the details and documents. Administrators can mark it *Confirmed with sponsor* or *Declined*, edit it, add more documents, or add a bursary for a learner who did not apply online.

### Pause automatic messages for existing learners (update 055)

Run `supabase/migrations/20261208000055_messages_paused.sql` once in the Supabase SQL Editor, and redeploy the **Application-email** Edge Function.

- **Register learner:** tick *Existing learner – pause automatic messages* for someone who was with us before the system.
- **Import from spreadsheet:** *Pause automatic messages for these learners* is ticked by default.
- **Learner file:** a yellow bar shows when messages are paused, with **Switch messages on**. A small *Pause automatic messages* link pauses any learner.
- **Student Management:** filter *Messages paused* to see them all, and **Switch messages on for all** when you are ready.
- While paused, the learner gets no payment reminders, birthday wishes, timetable or uniform emails and no bulk SMS. Everything else (class, attendance, results, finance, reports) works as normal. Each pause and switch-on is recorded in History.

### Student portal (update 056 + redeploy Application-email)

Learners sign in with the login details the office sends them (they choose their own password from the email link; "Forgot password?" on the sign-in page sends a new link). Their menu:

- **My Home** – tiles for the next online class, attendance (and absences that still need proof), fees outstanding and new messages; notices; their learner file, card, results and documents. "Something wrong?" sends the office a message.
- **My Classes** – upcoming online classes with a **Join class** button (highlighted 15 minutes before), the weekly timetable, and the history of all classes (held / cancelled, recordings, and whether they were present).
- **My Attendance** – every register with present / late / absent / excused. For an **absence** the learner must choose the reason, explain it and **upload proof** (doctor's letter, death certificate, …). A reason without a file cannot be sent.
- **My Payments** – tuition plan, next payment, online payment (if PayFast is on), banking details with their student number as reference, uniforms, bursary and invoices.
- **Messages** – learners can write to the administrators and their own facilitator(s), and reply to anyone who wrote to them (e.g. Management). Files (e.g. proof of payment) can be attached.

Staff:

- **Online Classes** (Management, admins, facilitators for their own classes) – schedule a class on Teams / Google Meet / Zoom with the link, change or cancel it (with reason), mark it held, add a recording link, take the register. The learners of the class get a portal notification for each of these, plus an email if ticked (learners with paused messages are skipped). Upcoming and History tabs keep every online class.
- **Attendance → Absence reasons** – open the proof, then **Accept** (the register shows *Excused*) or **Not accepted** with a reason (the learner is told and may send new proof). Administrators and the class facilitator get a notification when proof comes in.
- **Notices to Learners** – a notice for all learners (admins) or one class (admins and that class's facilitator); learners see it on My Home and get a notification.
- **Messages** – facilitators can now chat with the office and their own learners; admins and Management can message any learner (button **Message** on the learner file).
- Everything is recorded in **History** under "Online classes & absence reasons".

Setup: run `supabase/migrations/20261208000056_student_portal.sql` in the SQL editor, then redeploy the **Application-email** function (new "online-class" email).

### Portal login links – enrolled learners only

Only learners with status **Active** (enrolled) can get a portal login link. On a learner file, the "Learner portal access" box has **Send login details** (Management: **Create login and email it** when there is no login yet). On **Student Management**, choose status *Active* (or the new *Portal* filter) and click **Email portal login link to all …**: learners with a login get a new link; Management (with the security code) also creates logins for those who have none. The email function refuses learners who are not Active (redeploy Application-email).

### Sign-in page and new accounts (update 057)

The sign-in page no longer shows "Want to study with us?" / "Already applied?" (applicants use the application link directly). "Create an account" as a learner only works with the email address of an **enrolled (Active)** learner file that has no login yet; anyone else is refused. Every new account – learner or staff – still waits for Management's approval (Settings → Users & roles). Run `supabase/migrations/20261208000057_learner_signup_guard.sql`.

### Login link per learner, with history (update 058)

On a learner file, click **Portal login** at the top (or scroll to "Learner portal access") and click **Send login link**. Below it, **Login link history** shows how many times it was sent, each date and time, who sent it (or "by the learner" for Forgot password), the email address and whether it was sent or failed. Run `20261208000058_login_link_history.sql` and redeploy Application-email.

### Documents up to 10 MB (update 059)

Application documents (online form and the applicant's application page) and proofs of payment can now be up to 10 MB each (was 5 MB). Run `20261208000059_upload_10mb.sql`.

### Notice when an applicant sends documents (update 060)

When an applicant uploads documents on their application page (missing documents, or signed documents after approval), administrators and Management get a bell notification "Documents received: name (reference)" that opens the application. Files sent together give one notice with the number of files. It is also in History (Applications & admissions). Run `20261208000060_applicant_upload_notice.sql`.

### Dates show the time too
Anything that records *when something happened* (messages, notifications, uploads, payments captured, approvals, emails sent, history) now shows the date **and** time, e.g. `08 Dec 2026, 14:05`. Plain calendar dates (birthdays, start dates, due dates) stay date only, because they have no time. Frontend only – no SQL needed.

### Email links always open
Password, portal and application links in emails no longer depend on SITE_URL being right. They use the CNS-IMS page the staff member pressed the button on, otherwise SITE_URL, otherwise the live address `christ-s-github.vercel.app`. Other addresses are ignored for safety. If you add your own domain later, set SITE_URL to it (or list extra ones in EXTRA_SITES, comma separated). Redeploy **Application-email** to switch this on. Links sent before the redeploy still carry the old address – send new ones.

### Proof of payment is optional on the application form
Applicants can submit without proof of payment of the registration fee. The upload is still offered (marked optional), the banking details still show, and after submitting they see "Next step: pay the registration fee". The office follows up with the "Emails to applicant" / request-documents email on the application page. Frontend only – no SQL.

### Separate portal addresses (students / admin / management)
CNS-IMS can run on four addresses of your own domain, all pointing at the same Vercel project:
- `student.christnursingsolution.co.za` – learners only
- `admin.christnursingsolution.co.za` – administrators and staff (Management may also sign in here)
- `facilitator.christnursingsolution.co.za` – facilitators
- `management.christnursingsolution.co.za` – Management only

Each shows its own sign-in page. Someone who signs in on the wrong one is told which portal is theirs, with a button to go there. `christ-s-github.vercel.app` keeps working for everyone.

Setup: add the three addresses in Vercel → Settings → Domains, and a CNAME record for each (`student`, `admin`, `facilitator`, `management`) at Webisage with the value Vercel shows. Once all three are green, add the Supabase secret `PORTAL_DOMAIN` = `christnursingsolution.co.za` and redeploy **Application-email**, so every email link (login, password, portal, application tracking) opens the right portal.

### Registrations go to Management (061)
Every new account, on any portal, waits for Management. The bell shows "New registration waiting: Name – signed up on the Facilitator Portal · email", Management also gets an email with the details, and Settings → Users & roles shows which portal they used (Facilitator Portal suggests the Facilitator role). Run SQL **061** and redeploy **Application-email**.

### Application form address
`applications.christnursingsolution.co.za` opens straight on the application form (no sign-in). Admissions → "Public application link" shows this address when you use CNS-IMS on your own domain, and "track my application" emails use it once PORTAL_DOMAIN is set. Setup: Vercel → Add Existing `applications.christnursingsolution.co.za`, and one CNAME `applications` in cPanel with the value Vercel shows.

### One application per person (062)
The application form refuses a second application with an ID / passport number (spaces and dashes ignored) or email address we already have in Admissions, or an ID number of an existing learner. The applicant sees "We have already received an application…" with a "Track my application" link. To let someone apply again, delete or change their old application first. Run SQL **062**.

### Bursary fee note
When an applicant chooses "I have a bursary or sponsor", the form states that course fees change when a bursary, sponsor, employer or other party is involved, and that the fees are confirmed once the bursary is confirmed.

### Management can delete learners and applications (063)
- **Learner file → Delete** (Management, with security code and a reason): removes the learner, their application(s), checklist, marks, attendance, learner-only portal login and uploaded files. Payments and invoices stay as financial records. The person can apply again. Administrators can still only *request* a delete; when Management approves it, the application and login are removed too (files only with Management's direct delete).
- **Application → Delete** (Management): removes an application that is not a learner yet, with its documents and bursary details. For an enrolled applicant, delete the learner instead.
- Every delete is written to History with who, when and why. Run SQL **063**.
- Fix (**064**): payments, online payments, payment requests and item loans of a deleted learner/application are kept, labelled "Deleted learner: Name (SN…)" (shown on Finance). Run SQL **064** before deleting.
- **Delete several at once:** Management sees tick boxes on Students and Admissions. Tick the rows (or the header box for everything shown), then "Delete all N" – one reason and one security code for the whole batch. A wrong code stops before anything is deleted; anything that can't be deleted is listed.
- **065:** when deleting applications, Management can tick "Also delete the learner" for applicants who were already enrolled (one or many). Without the tick those are skipped with a message. Run SQL **065**.

## Automatic WhatsApp for applicants (update 066)

Applicants get the same messages on WhatsApp as by email: application received, being reviewed,
provisionally accepted, approved, not successful, enrolled, and the signed-documents reminders.

1. Run `supabase/migrations/20261208000066_whatsapp.sql` in the Supabase SQL Editor.
2. Redeploy the `application-email` function.
3. In Meta (WhatsApp Manager) create the 7 templates shown under **Communication → WhatsApp**
   (category Utility, language English) and wait until they are approved.
4. Add the secrets `WHATSAPP_TOKEN` (permanent system-user token) and `WHATSAPP_PHONE_ID`
   under Supabase → Edge Functions → Secrets. Never put them in `.env`, Vercel or a chat.
5. Under **Communication → WhatsApp** tick the switches and Save (both are off by default).

Optional secrets: `WHATSAPP_LANGUAGE` (default `en`), `WHATSAPP_API_VERSION` (default `v23.0`).
Each WhatsApp is logged in `email_log` as `whatsapp:<type>`; a WhatsApp failure never stops the email.

## POPIA consent for the learner's photograph (update 067)

Once a learner is fully accepted (enrolled), their student portal asks them to read the POPIA notice,
tick their consent and upload their own photograph (an optional second tick allows photos on the
website / social media). The office is notified, the consent wording and date are kept on the learner,
and every step is in the history. The learner can change the photo or withdraw consent at any time
(the photo is then removed). The learner file shows the consent status next to the photo.
The enrolment email tells the learner to do this.

Run `supabase/migrations/20261208000067_photo_consent.sql`, then redeploy `application-email`.

## No longer a student (update 068)

Instead of deleting, a learner who left can be marked **No longer a student** (button on the learner
file) with a reason. Their file, payments, marks, attendance and history stay; every course they were
doing ends and they lose access to the student portal. Administrators can do it too: with the
management security code at once, otherwise it waits for Management's approval. They are listed under
**Students → No longer a student** with the date and reason. If they come back, set their status back
to Active under Edit and portal access returns by itself.

Run `supabase/migrations/20261208000068_no_longer_a_student.sql` (after 067).

## Applying again after leaving (update 069)

The one-application rule now only blocks someone with an application still being handled, or who is a
current / completed learner. Deleted learners, learners who are deregistered / no longer a student, and
applicants who were not successful or withdrew can apply again with the same details. When the new
application is enrolled, the old learner file is reused (the old course stays in the history) and
portal access returns. Run `supabase/migrations/20261208000069_apply_again_after_leaving.sql`.

## Was the email delivered / opened? (update 070)

Brevo reports back what happened to every email: delivered, opened, link clicked, bounced, blocked or
marked as spam. It shows as a label on each email under the application's **Emails** card and on the
learner file (**Emails sent**). Hover over a label to see the times.

1. Run `supabase/migrations/20261209000070_email_tracking.sql` and redeploy `application-email`.
2. Make up a long random word (letters and numbers) and save it as the Edge Function secret
   `BREVO_WEBHOOK_KEY`.
3. In Brevo: **Transactional → Settings → Webhooks → Add a new webhook**. URL:
   `https://<project>.supabase.co/functions/v1/Application-email?brevo=events&key=<the same word>`.
   Tick: Sent, Delivered, Opened, Clicked, Soft bounce, Hard bounce, Invalid email, Blocked, Spam, Error.

"Opened" is a good sign but not proof: some email apps open emails automatically, and some block the
tracking picture, so an email can be read without showing "Opened".

## Changing a learner's status / Completed rule (update 071)

Run `supabase/migrations/20261209000071_status_fix_completion_rule.sql`.

- Fixes the error `invalid input value for enum student_status: "deregistered"` when changing a learner's status.
- A learner (or one of their courses) can only be set to **Completed** once the course has run its full duration:
  the class/group end date, or otherwise the start date (group start or registration date) plus the course duration
  (Qualifications → duration, or the website course duration, or the number of monthly payments).
  If no duration is recorded for a course, there is no limit. The student form shows from which date Completed can be chosen.

## 2027 intake: dates "to be confirmed" (update 072)

Run `supabase/migrations/20261209000072_dates_to_be_confirmed.sql` and redeploy `application-email`.
When a class has no start or orientation date yet, the emails, "Track my application" page and the
enrolment letter say the starting date and orientation date **will be confirmed**. As soon as you fill in
the dates on the class (System Settings → Classes & intakes), the real dates are shown instead.

## Hold the student portal details (update 073)

Run `supabase/migrations/20261209000073_hold_portal_details.sql` and redeploy `application-email`.
Admissions shows a switch **"Student portal link & login details for new registrations"**. While it is
**On hold** (the default), the "enrolled" email does not include the portal link or the photo request;
it says the details will follow closer to the start of classes. When the time comes, send them from
Student Management → **Email portal login link**, and press **Start sending portal details**.

## Acceptance email for learners registered by hand

Redeploy `application-email`. A learner added by hand in Student Management gets **no** email automatically. On the learner's file,
**Emails sent** shows every email to the learner and about their application, with Delivered / Opened
(from the Brevo webhook), and a **Send acceptance email** button to send it (again).

## Upload many documents at once (learner file)

On a learner's file, **Document checklist → Upload many documents at once (computer / Google Drive)**.
Pick several scanned files (or choose *Google Drive* in the Windows file window when Google Drive for
desktop is installed), drag them in, or pick the ZIP that drive.google.com makes when you download
several files. Each file is matched to a document by its name (ID, photo, proof of address, matric …);
check the list, then **Upload** – each document is marked Received.

## Checklist without "Portfolio of Evidence" and "Student agreement" (update 074)

Run `supabase/migrations/20261210000074_remove_poe_agreement_documents.sql`. Both are taken off every
learner's document checklist (kept only where a file was already uploaded) and new learners don't get them.

## See exactly which email was sent (update 075)

Run `supabase/migrations/20261210000075_email_copies.sql` and redeploy `application-email`.
Every email the system sends is kept; **View email** (on the learner's "Emails sent" and the
application's "Emails") opens it exactly as the learner received it. Optional: System Settings →
"Send a copy of every email to" (e.g. admin@christnursingsolution.co.za) also sends a BCC copy there.

### Update 076 – did the applicant open their emails / "Track my application" page?

Run `supabase/migrations/20261210000076_tracking_page_views.sql` in the Supabase SQL editor.
On an application's page, the "Emails to applicant" card now shows:
- **Emails opened** – how many of our emails they opened and when (needs update 070 and the Brevo webhook).
- **"Track my application" page** – how many times they opened it, when last, and whether from the email link or by typing their reference + ID. Staff visits are not counted; repeat visits within 10 minutes count once.

### Update 077 – hold a class's dates ("To be confirmed")

Run `supabase/migrations/20261211000077_hold_class_dates.sql`, then deploy the email function again.
Settings → Classes → edit a class → tick **"Dates on hold"**. While ticked, applicants and learners in that class
see "To be confirmed" for the start and orientation dates in emails, on their application page and on the
enrolment letter. The dates can still be filled in for planning. Classes starting in 2027 (or named 2027) start on hold.

### Update 078 – applicants' messages in the system (no more replies in Gmail)

1. Run `supabase/migrations/20261211000078_applicant_messages.sql`, deploy the email function again.
2. Straight away: applicants can write to you from their "Track my application" page. Messages show on the
   application ("Messages from the applicant"), on the learner file and under Admissions → "New messages".
   You answer from the system; the answer is emailed and also shows on their page.
3. Email replies (when they press Reply on our emails):
   - In your domain's DNS (cPanel → Zone Editor) add MX records for the sub-domain `reply.christnursingsolution.co.za`
     pointing to Brevo's inbound servers (values on Brevo's "Inbound parsing" help page).
   - Supabase → Edge Functions → Secrets: `BREVO_WEBHOOK_KEY` (any long random word) if not there yet.
   - Settings → Institution → "Replies from applicants go to": `replies@reply.christnursingsolution.co.za` → Save →
     "Connect to Brevo". From then on every email's Reply-To is that address, and replies (with attachments up to 5 MB)
     appear on the applicant's application.

### Update 079 – Email page (write to anyone)

Run `supabase/migrations/20261211000079_mailbox.sql` (after 078) and deploy the email function again.
Menu → **Email** (administrators and Management): Inbox / Unread / Sent / Archived, conversations per email address,
"New email" to any address (Cc, up to 5 attachments, 10 MB together), reply in the conversation, archive.
To receive *all* office email here: set up the reply inbox (update 078), then in cPanel → Email → Forwarders forward
admin@christnursingsolution.co.za to replies@reply.christnursingsolution.co.za (a copy stays in the normal mailbox).
For emails to come *from* the academy's own address, authenticate the domain in Brevo (Senders, domains & IPs) and set
EMAIL_FROM to that address.

### Update 080 – admin@, info@ and payments@ connected to the system

Run `supabase/migrations/20261211000080_system_mailboxes.sql`, deploy the email function again.
Settings → Institution → "The academy's mailboxes": list the addresses (comma separated).
- Receiving: in cPanel → Email → Forwarders, forward each address to the system's inbox address
  (replies@reply.christnursingsolution.co.za, update 078). A copy stays in the normal mailbox. The Email page shows
  which mailbox each email came to, with a filter per mailbox.
- Sending: on the Email page choose "From". Needs the domain authenticated in Brevo. Answers go back to that mailbox
  (and through its forwarder into the system).

## New layout: Today, My Home and joined pages (no database update)

The menu is grouped into sections (Today, Learners, Teaching, Money & stock, Talk, Academy, Oversight, Settings).
Nothing was deleted and no data changes – every old page still works at its old address; some are now tabs of a joined page:

- **Today** (`/`): number cards, the *Needs action* list, this week's classes, recently enrolled.
- **My Home** (JOINED): staff `/my-home` + My staff portal; learners My Home, My Classes, My Attendance, My Payments.
- **Class calendar** (JOINED): Timetables + Online classes.
- **Inventory & uniforms** (JOINED): Stock (Management) or Stock desk (administrators) + Uniform orders.
- **Communication** (JOINED): New (choose who, then how: portal notice, email, message – with one sent history), Notices, Email, Messages, Applicants, SMS.
- **Courses & fees** (ONE LIST, `/courses`): every course with fee, accreditation, curriculum, website and the 5 steps before it can open.
- Search box at the top: learners, applications and staff.

## Update 081: uniform and stationery reminders

Run `supabase/migrations/20261212000081_learner_reminders.sql`, then deploy the `Application-email` function.

- Each learner file has a **Reminders** card: **Send uniform reminder** (the uniforms for their course with sizes, prices, how to order and the banking details) and **Send stationery reminder** (the list in System Settings → Institution; one item per line, `*` in front = bold).
- Email always. SMS only when *Communication → Automatic SMS → Uniform & stationery reminders* is ticked; WhatsApp only when connected and the templates `cns_uniform_reminder` / `cns_stationery_reminder` are approved.

## Update 082: uniforms by gender

Run `supabase/migrations/20261212000082_uniform_gender.sql`. Each uniform has **Who wears it** (Everyone / Female / Male). The uniform reminder sends each learner the uniforms for their gender (from their registration) – e.g. female scrubs + female jacket – plus the ones for everyone. The scrubs are added again if missing and switched on (R650).

## Update 083: scrubs for every course except Social Auxiliary Worker

Run `supabase/migrations/20261212000083_scrubs_all_courses.sql`. Puts *Female scrubs* and *Male scrubs* (R650, XS–XXXL, name + emblem, pictures from the order forms) on, for all courses except Social Auxiliary Worker. Other scrubs items are switched off (not deleted).

## Update 084: Social Auxiliary Worker golf shirt

Run `supabase/migrations/20261212000084_saw_golf_shirt.sql`. The golf shirt (pink / green, females and males) is switched on for the Social Auxiliary Worker course and goes in their uniform reminder; until a price is set it shows "Price: ask the office". Jackets are for every course.

## Update 085: uniform colour by gender

Run `supabase/migrations/20261212000085_colour_by_gender.sql`. Each colour of a uniform can be for Everyone / Females / Males (under its picture in Uniforms & prices). The Social Auxiliary Worker golf shirt: pink for females, green for males – in the reminder email and on the order screen.

### Update 086 – uniforms ordered and paid online (PayFast) + tracking
- Learners: **My Home → My Uniform**. They see their orders with a tracker (Ordered → Ready to collect → Collected) and can order a uniform for their course and gender and pay with PayFast.
- When PayFast confirms the payment, the payment is recorded (category Uniform) and the order is created as **Ordered** automatically.
- The uniform reminder email has an **Order & pay for my uniform** button (only when online payments are switched on) and a link to My Uniform.
- Run `supabase/migrations/20261212000086_uniform_payfast.sql`, then redeploy the `application-email` function.

### Update 087 – uniform order link (no login), POP upload, basket, SAW colours
- Every learner has a private **uniform order link** (`/uniform-order/<token>`), in the uniform reminder email and under the learner file → Reminders → **Copy order link**. No student portal or login is needed.
- The learner adds one or more uniforms (with quantity; a female SAW learner may choose pink, green or both), then either **pays online with PayFast** or chooses **I paid by EFT / at the bank** and uploads the POP. A POP order goes to Management's Approvals; once approved the orders become **Ordered**.
- The same page lists all their uniform orders with the tracker. My Home → My Uniform in the student portal shows the same page.
- SAW golf shirt: pink = females only, green = everyone.
- Run `supabase/migrations/20261212000087_uniform_order_link.sql`, then redeploy the `application-email` function.

### Management: view the Admin, Facilitator and Student Portal
- Management only: top bar → **View portal** → Management Portal / Admin Portal / Student Portal… (choose a learner).
- Admin Portal: the menus and pages exactly as administrators see them (Management keeps its own rights).
- Student Portal: that learner's own portal, **look only** – every change, upload, payment or message is blocked while previewing.
- A yellow bar shows what you are viewing, with **Back to Management**. Signing out ends the preview.

### Update 088 – existing learners: own monthly fee and payments made before the system
- Register a learner with **Existing learner** ticked → new box **Fees – existing learner**: payment plan with their own monthly fee / months / first month (filled in from the course, can be changed), and what they **already paid before the system** (registration fee, tuition so far, date of last payment).
- Learner file → Tuition fees: **Change plan / monthly fee** and **Payments before the system** for learners already registered.
- Old payments need no POP. Management records them with the security code; an administrator's entry goes to Approvals.
- Months that were due before the old payments' date get no late penalty.
- Run `supabase/migrations/20261214000088_opening_payments.sql`.

### Update 089 – old payments one by one (late penalties)
- "Payments before the system" now takes **each tuition payment with its own date and amount** (press **Add payment** for more), plus the registration fee and its date.
- Because each payment has its real date, months paid after their due date get the **late penalty** automatically, as in the system.
- Run `supabase/migrations/20261214000089_opening_payments_itemised.sql` (after 088).

### Update 090 – edit payments and late payment option
- Learner file → Payments: Management sees a **pencil (Edit)** on each recorded payment. Change the amount, date, method, category, reference, notes or late month; give a reason and the security code. Every change is logged (before and after). PayFast payments: amount, date and method cannot be changed.
- When recording a tuition payment, tick **Late payment** and choose the month: that month is charged the late penalty (Late penalty % in System Settings, 33%).
- "Payments before the system": each row has **Late payment (33% penalty)** – On time or Late – Month.
- Run `supabase/migrations/20261214000090_edit_payments_late.sql` (after 088 and 089).

### Update 091 – month paying for, date paid, on time / late
- Recording a tuition payment: the **Date paid** picks the month by itself (25 July – 7 August = the July payment, on time); choose **Month paying for** to change it and the **Date paid** – the form shows **On time** or **Late** by itself (late = paid after that month's due date; the late penalty is charged). The late tick box is gone.
- The payment goes to that month (extra goes to the oldest unpaid month).
- Tuition fees table: new **Date paid** column with On time / Late; the top box now shows **To pay now** and, separately, what is still to come in later months.
- Learner portal: **Payments received** list (date paid, month, on time / late); home tile shows "Fees to pay now" and the last date paid.
- Management: the Edit pencil can change the date paid and the month.
- Payments before the system: each row has **Month paying for** with On time / Late.
- Run `supabase/migrations/20261214000091_payment_month.sql` (after 090).

### Update 092 – uniform already paid and received
- Uniform order form (Inventory & uniforms → Order uniform, or the learner's file → Uniforms): tick **Already paid and received**, choose the uniform/size/colour, type the amount paid, date paid and date received.
- No proof of payment, no email to the learner, no stock taken off. The uniform shows as **Collected** with "Paid & received before the system", and the payment is on the uniform account.
- Management with the security code: recorded at once. Administrators: goes to Management on Approvals.
- Run `supabase/migrations/20261214000092_uniform_already_received.sql`.

### Update 093 – fees per class / intake
- System Settings → **Classes & intakes** → Edit a class: new **Fees for this class / intake** (registration fee, monthly fee, number of months, full tuition fee). Leave empty to use the course's fees.
- New learners registered in that class, and their payment plan, start with the class's fees (can still be changed per learner).
- Applications for that class owe the class's registration fee.
- Learners already registered keep their own payment plan (change it on their file under Tuition fees if needed).
- Run `supabase/migrations/20261214000093_class_fees.sql`.

### Dates always day/month/year
- Every date box now shows and takes **dd/mm/yyyy** (e.g. 07/08/2026 = 7 August 2026), whatever the language of the computer or phone. Type the digits (the slashes are added) or press the calendar icon.

### Update 094 – give learners already in a class the class fees
- System Settings → Classes & intakes → **Learners & fees** (Management): the learners in that class with their fees now and the class fees. Tick who must change, type the security code, press **Give … learners the class fees**.
- Their payment plan (and portal) gets the class's monthly fee / months (or full fee); learners without a plan get one. Payments already made stay. Every change is logged.
- Run `supabase/migrations/20261214000094_apply_class_fees.sql` (after 093).
- **Facilitator Portal…** (View portal menu): choose a facilitator and see their portal – their classes, timetable, registers, marksheets and online classes. Look only, like the Student Portal.

## Attendance: day report and one register per period

- **Attendance → Day report**: choose a day (and optionally a class) to see every register taken that day. Each learner shows P / L / A / E per period and a result for the day (Present, Part of the day, Absent, Excused, Not marked), with the absent learners listed by name. **Print / save as PDF** prints the report.
- **Take register**: after choosing the class and date, the class's timetable periods for that day appear as buttons; tap one to fill in the times, module and venue. A new register starts on the first period that has no register yet.
- Only one register per class per period: if a register already exists for an overlapping time on that day, saving is blocked and a link opens the existing register instead. No database update is needed for this.

## Payment reference = name and surname; fees at the admin desk only

- Every payment instruction now tells learners (and applicants) to use their **name and surname** as the payment reference (e.g. "Thandi Mokoena"): My payments on the portal, invoices, the uniform order page, the application status page, payment-reminder emails and SMS, uniform reminder emails and the application email. Captured uniform payments and admin payment forms fill in the name and surname by default.
- Learners are told that fees and payments are handled only at the admin desk or on their portal, never by a facilitator: on My payments, invoices, reminder emails, the portal's Messages tile and page, and a banner when a learner opens a chat with a facilitator. Facilitators' Messages page tells them to send fee questions to the admin desk.
- The emails change only after the edge function is redeployed.

## Class lists and alphabetical registers

- Learners in registers, the day report, hours report and class lists are always in alphabetical order: surname, then first names (capital letters don't matter).
- **Attendance → Class list**: choose a class to see a numbered list (No., Surname, First name(s), Student number, Signature). **Print / save as PDF** prints exactly the same list. The register page has a "Print the class list" link.

## Day report and class list on every staff portal (database update 095)

- Run `supabase/migrations/20261215000095_attendance_reports_all_staff.sql` in Supabase.
- Management, administrators, facilitators and other staff (the "staff" role) can all see **Attendance → Day report** and **Class list** and print them. Learners cannot.
- Other staff see only these two tabs (view and print, no taking registers) and only names, student numbers and attendance marks – no ID numbers or other personal details.
- Facilitators see only their own classes; Management and administrators see every class.

## Forms & signatures with the Wacom signature pad (database update 096)

- Run `supabase/migrations/20261215000096_signed_forms.sql` in Supabase. It adds four starting forms: Early departure form, Written warning, Student code of conduct, Terms and conditions. Change their wording under **Forms & signatures → Form templates**.
- **Forms & signatures → Sign a form**: choose the learner and the form, fill in the details (reason for leaving early, or the warning and what happened), tick that the learner read it, and the learner signs. **Save signed form** keeps the exact text, the details, the signature, the date and time and who witnessed it. It cannot be changed afterwards; only Management can delete one signed by mistake.
- **Wacom STU signature pad** (STU-300/430/500/530/540): plug it into the computer, open the system in **Google Chrome or Microsoft Edge**, press **Connect signature pad** and choose the Wacom pad (first time only). The ink shows on the pad as the learner writes. No Wacom software is needed; close other signature programs if the pad says it is busy. Without the pad, the learner can sign in the box with a mouse, touch screen or phone.
- Signed forms show on the learner file (with a "Sign a form" button), and learners see their own under **My Signed Forms** on the portal. Facilitators can sign and see forms for their own learners.
- **Mistakes when signing**: the learner taps **CLEAR** at the bottom left of the pad's screen with the pen, or staff press **Clear – sign again** on the computer. Both wipe the signature so the learner can sign again.
- **Witness signature (database update 097)**: run `supabase/migrations/20261215000097_witness_signature.sql`. After the learner signs, the staff member who witnessed it signs in box 4 (press **Connect signature pad** in that box so the pad switches to the witness, or sign on screen). Both signatures print on the form.

## Gmail emails on the Email page

Gmail cannot be opened inside the system, but Gmail can forward a copy of every email to the system's inbox address
(update 078, `replies@reply.christnursingsolution.co.za`). The original stays in Gmail.
1. The reply inbox (update 078) must work first: MX records for `reply.christnursingsolution.co.za` → `inbound1.sendinblue.com` (priority 10) and `inbound2.sendinblue.com` (priority 20), Settings → Institution → reply inbox → Connect to Brevo.
2. Gmail → Settings → See all settings → Forwarding and POP/IMAP → Add a forwarding address → the inbox address → Gmail sends a confirmation email, which appears on the Email page → open it and use the code or link → choose "Forward a copy of incoming mail to …" and "keep Gmail's copy in the Inbox" → Save.
3. Optional: add the Gmail address to Settings → Institution → "The academy's mailboxes" to filter those emails on the Email page.
Answers are sent from the academy's address (Gmail addresses cannot be used as the sender); replies come back into the system.
Everyone with access to the Email page (administrators and Management) can read these emails.

## Online learning (update 098)

Run `supabase/migrations/20261215000098_online_learning.sql` once in the Supabase SQL editor.

- **Teaching → Online learning** (Management, admin, facilitators): choose the class, then **Add work**:
  textbook (PDF), video (YouTube link or a file up to 50 MB), link, notes/worksheet, or a **task to hand in**
  (instructions, optional file, hand-in date and total marks). The eye button hides/shows work for learners.
- **Marking** tab: every learner of the class with *Not handed in / Handed in – mark it / Marked*. Open a learner,
  read the answer or file, give a mark and feedback. After marking the learner can no longer change the answer.
- Learners: **My Home → Online Learning** shows the work of their class (and extra courses): open the textbook,
  watch videos inside the page, and hand in tasks (typed answer and/or a file). They see their mark and feedback there.
- Facilitators only see and change work of classes they teach; learners only see published work of their own classes.
  Files are in the private storage bucket `online-learning` (created by the update).
- Long videos: upload them to YouTube as **Unlisted** and paste the link (files are limited to 50 MB).
- Only upload textbooks the academy has the right to share with its learners.

## Money report, invoices & quotations, bursaries (update 099)

Run `supabase/migrations/20261215000099_quotations_custom_invoices.sql` in the Supabase SQL editor.

- **Finance → Monthly report** (Management): total money received in a month, by payment type, and per class: how many learners paid, how many did not, and the amount. Click a class to see the names (learners on a bursary or already paid up are marked).
- **New invoice / quotation** (Finance, or a learner's file → Invoices → "Own lines / quotation"): for a learner, a bursary sponsor, or someone who is not a learner. Invoices are numbered INV2026-0001, quotations QUO2026-0001.
- **Finance → Bursaries**: every bursary with sponsor, amount and status, with "Invoice sponsor" / "Quotation" links.

## Course duration, due date and no-refund rule on invoices (update 100)

Run `supabase/migrations/20261215000100_invoice_duration_refund.sql` (after 099). Invoices and quotations now show the course, its duration (Settings → Courses → Duration, or typed on the form) and the class dates, a payment due date, and the no-refund rule.

## Everything sent goes into the History (update 101)

Run `supabase/migrations/20261215000101_history_sent_items.sql`. Every email, SMS and WhatsApp message (also resends, reminders, mailbox replies and automatic emails) appears in History under "Emails, SMS & WhatsApp sent", and every new invoice / quotation under "Payments". Prints of signed forms, class lists, attendance reports and the monthly money report are now recorded too.

## Online Campus for online learners

Learners whose class is an online class (or whose learning mode is "online") get **My Home → My Online Campus** (`/my-learning`) and land there when they log in. One page with its own menu: Home (programme progress, next online class with Join and a countdown, upcoming assessments, latest announcement), My Programme, Learning Materials, Formative Assessments, Practical Learning, Online Classes, Announcements and My Profile. Face-to-face learners do not see it. No database update is needed.

## Subjects per staff member (update 102)

Run `supabase/migrations/20261216000102_staff_subjects.sql`. When adding or editing a staff member, tick the subjects (class + module) they teach – also before they have a login. When their login is linked later, they see only those classes' learners and those learners see them.

### Course per staff member (update 103)
When adding or editing a staff member, tick the course(s) they teach under
"Which course do they teach?". Once their login is linked (Facilitator role),
they see only the learners of those courses, and those learners see them.

### Delete a course + online learners to the online class (update 104)
- Courses & fees: each course has a **Delete** button (Management). If learners,
  classes or applications are on it, choose the course to move them to; nobody
  is deleted and they stay in their own class. Tick "Keep them as Online
  learners" to mark them and their class Online. Fees already owed stay the same.
- A learner or applicant who is (or becomes) Online is put automatically in the
  online class of their course (newest open class that has not ended). A class
  picked by hand is kept.

### Uniforms ordered before the system + who collected (update 105)
- Uniform order form: "Was this uniform already ordered before the system?" –
  new order / ordered & paid, not collected yet (shows Ordered) / ordered, paid
  and collected (shows Collected). "Mark collected" asks who collected it: the
  learner or someone else (name and surname); it shows on the order.

The Tuition fees table is fetched fresh with the payment records (every 20 seconds), so deleting a payment shows in both.

### Learner score (update 106)
- Each learner gets a score out of 100: payments 30%, class attendance 30%,
  work & assessments 20%, attitude & discipline 20% (warnings from Forms,
  plus staff Good / Concern notes; last 12 months). Update 107: early
  departure forms (last 12 months) take 5 points each off Class attendance.
  A part with no information yet is left out.
- Learner file: "Learner score" card with the breakdown, and Good / Concern
  notes (admins, and facilitators for their own learners).
- LEARNERS → Learner scores: every current learner, lowest first, by class.
- Learners see their own score and notes on My Home.

### Code of conduct & terms: read only, signed at the academy (update 108)
New learners only read the Student code of conduct and the Terms and conditions
on their status page; they sign them at the academy on the signature pad
(Forms & signatures). No upload and no reminders for these. Under System
Settings → Documents for new students each document can be set to: sign &
upload, read only – signed at the academy, or read only – for information.

### Update 109 – Finance Portal (expenses, rent, payroll, income)
- New separate **Finance Portal** for Management at `/finance-portal` (or `finance.<your domain>` once that address is added in DNS and Vercel). It has its own menu and asks for the Management security code once per browser tab.
- **Overview**: money in by type, money out (expenses + staff pay), profit or loss for the month and the year, what learners still owe and what is overdue, regular bills still open, and a 12-month in/out chart.
- **Student fees & outstanding**: the existing Finance pages (accounts, arrears, payments, invoices, bursaries).
- **Payroll**: active staff with their rate or salary and the month's payslips (paid / not paid).
- **Expenses & bills**: record any expense with a photo or PDF of the slip; set up regular bills such as the building rent once and press "Record payment" each month (a bill can only be recorded once per month).
- **Reports**: income statement for any period and Excel downloads (payments, expenses, payroll, month-by-month summary, what each learner owes).
- Database: `expenses`, `recurring_expenses` and a private `expense-receipts` storage bucket, all Management only. Every expense added or deleted is written to History.

### Update 110 – Council licence (SACSSP) for Social Auxiliary Worker learners
- Only learners on a Social Auxiliary Worker course (main or extra course) see **Council licence (SACSSP)** on My Home and can upload a photo/PDF with the registration number and valid-until date.
- Administrators and Management see new uploads under **Learners → Council licences** (with a counter) and on the learner file, and **Approve** or **Decline** (a reason is required). The learner gets a notification and can upload again after a decline, or upload a renewed licence later.
- Files are in the private `council-licences` storage bucket. Uploads, approvals and declines are written to History.

### Update 111 – Leads
- **Learners → Leads** (administrators and Management): everyone who asked about a course – walk-ins, calls, WhatsApp, Facebook, website and referrals – with a counter for follow-ups that are due.
- Steps: New → Contacted → Interested → Applied → Enrolled, or Lost (with a reason).
- Each lead has Call / WhatsApp / "Send application link" / Email buttons, a "Write down a contact" form with the next follow-up date, and a timeline of every contact and change.
- Website enquiries become leads by themselves. When the person applies with the same phone number or email, the lead moves to Applied, and to Enrolled when the application is enrolled.
- "Where leads come from" shows which adverts work. Only Management can delete a lead. New leads are written to History.

### Update 112 – Leads from online platforms
- Public page **/enquire** ("I want to study"): people leave their own name, number, course and question, and must tick POPIA consent. On your own domain it opens on applications.<domain>/enquire.
- **Leads → Get leads online** gives one link and a QR code per platform (Facebook, Instagram, TikTok, Google, WhatsApp, YouTube, LinkedIn, website, posters, radio), with an optional advert/campaign name. Each lead shows where it came from.
- Someone who asks again is not added twice: their lead gets a note and a follow-up for today. Admins and Management are notified of each new online lead.
- People are never collected from searches or social media without their consent (POPIA): they fill in the form themselves.

### Update 113 – New website design ("Modern")
- The website now has separate pages: Home, **Programmes** (with filters), a page per programme, **Fees**, **Admissions** (`/admissions-info`), **About us**, **FAQ**, **Contact** and **Privacy policy** (POPIA).
- The update fills in the six programmes (NQF level, credits, SAQA ID, QCTO accreditation, monthly tuition, programme content, career opportunities), the ten FAQ questions and the home page text, and switches the layout to "Modern (full website)". The old five FAQ questions are hidden, not deleted, unless you had changed them.
- Everything stays editable under **Website**: programmes (new field "Career opportunities"), FAQ & reviews (the "What our students say" section only shows when reviews are added), phone, email and address. You can switch back to another layout under Website → Home page & contact → Website layout.
- The "I want to study" and "Send an enquiry" forms ask for POPIA consent and arrive under **Leads** (source: website).

### Update 114 – Who's online & system usage report
- **Oversight → Who's online** (Management only): everyone who is signed in right now, per portal (Management, Finance, Admin, Facilitator, Staff, Student), with a green dot, the page they are on, since when and on which device. Orange = away (page closed or phone locked in the last 15 minutes), grey = offline. Refreshes by itself every 20 seconds. Management also sees "● 4 online" at the top of every page.
- **Usage report** tab: for any period (today, last 7/30 days, this or last month, or chosen dates) and per role: days used, visits, time in the system, pages opened, actions recorded in History, the parts each person uses most and when they were last seen. Click a person for a day-by-day breakdown. Print or download to Excel (both recorded in History).
- Time only counts while the system is open on the screen. Database: `user_presence` and `usage_daily`, readable by Management only. Let staff and learners know that system use is recorded (POPIA).

## Update 115 – Online learning: pictures and video uploads

- Run `supabase/migrations/20261222000115_online_pictures.sql` once.
- Online learning → Add work → **Pictures**: choose one or many pictures at once (each becomes its own item); learners see them in the portal and tap to enlarge.
- **Video**: upload a video file from the computer or phone (MP4, 50 MB at most) – it plays inside the learner portal – or paste a YouTube link for longer videos.

## Update 116 – Learner messages: own facilitator and classmates

- Run `supabase/migrations/20261222000116_learner_chat_classmates.sql` once.
- Learners can message only: the facilitator selected for them (their own facilitator, their class's facilitator or a module facilitator of their class), their classmates, and the office (fees and proof of payment). They can still reply to staff who write to them.

## Update 117 – Online learners: previous work, simpler portal

- Run `supabase/migrations/20261222000117_online_previous_work.sql` once.
- Classes → edit an **online** class → "Work done before the new portal": assessments handed in, out of, and the class average %. Learners see it in My Progress, added to work handed in on the portal. Programme time comes from the class start and end dates.
- Online learners no longer see Formative Assessments, Practical Learning, My Attendance, My Uniform or My Signed Forms.

## Update 118 – "campus" becomes "institution"

- Run `supabase/migrations/20261222000118_campus_to_institution.sql` once (form template wording). Forms already signed keep their wording.

## Update 119 – Register: knowledge, practical or both

- Run `supabase/migrations/20261222000119_register_class_type.sql` once.
- Take register → "Type of class": Knowledge module, Practical module, or Both. With Both, choose the knowledge module and the practical module.

## Update 120 – Online classes: dates and overall standing

- Run `supabase/migrations/20261222000120_online_progress_standing.sql` once. Online classes that started by March 2026 get 1 Feb 2026 – 28 Feb 2027 and standing "Good"; later classes are not touched.
- Classes → edit an online class → "Overall standing" (Excellent / Good / Satisfactory). Online learners no longer see the weekly timetable.

## Update 121 – Each online learner's overall progress

- Run `supabase/migrations/20261222000121_learner_online_progress.sql` once. Online learners of classes that started by March 2026 get a starting figure from 60 to 85 % (different per learner, fixed). Learners see "My overall progress".
- Change any learner: Online learning → choose the online class → Progress (Management / administrators).

## Update 122 – Online learners in the learner score

- Run `supabase/migrations/20261222000122_online_score_attendance_work.sql` once (or `supabase/manual/online_progress_all.sql` for 117–122 together).
- Online learners of classes that started by March 2026 get online attendance and work & assessments from 75 to 90 (different per learner). Registers and work on the new portal are added to it. The score shows "Online attendance" for online learners.

## Update 123 – Forms and letters CNS-F01 to CNS-F22

- Run `supabase/migrations/20261222000123_academy_forms_letters.sql` once.
- Forms & signatures → "Sign or print a form / letter": choose the learner and the form. Each form has its own boxes to fill in. Sign on the pad / screen, or "Print to sign on paper". CNS-F21 Recommendation Letter and CNS-F22 Practical Placement Request print on the letterhead with the watermark.
- Edit the wording under Form templates. Placeholders: {learner} {student_number} {id_number} {course} {class} {today} {details}.

## Update 124 – Hours bars follow the register's class type

- Run `supabase/migrations/20261222000124_hours_knowledge_practical.sql` once (after 119).
- "Both" registers count half the hours to knowledge and half to practical; registers with only a class type count to that type.

## Update 125 – Staff signatures; no learner signatures

- Run `supabase/migrations/20261222000125_staff_signatures.sql` once.
- Forms & signatures → My signature: each manager / supervisor signs once. It is placed on the letters and forms they print and used when a form is saved.
- Forms are signed by the supervisor / manager only (no learner signature). Forms signed before keep their learner signature.

## Update 126 – Practical letter: supervision only for Social Auxiliary Work

- Run `supabase/migrations/20261222000126_practical_letter_supervision.sql` once.
- CNS-F22 mentions supervision and assessment only for learners of the Social Auxiliary Worker course ({supervision}). CNS-F14 supervisor name is optional.

## Update 127 – One person, one learner file (duplicates)

- Run `supabase/migrations/20261222000127_one_person_one_file.sql` once.
- Learners → Duplicates (Management / administrators): learners and applications with the same ID / passport number, or the same name with the same cellphone or email. Choose the record to keep and merge: registers, payments, fees, documents, forms, marks, messages and the login move to it; the duplicate is removed. An application is linked to the existing learner.
- A learner can no longer be added with an ID / passport number another learner already has (spaces and dashes ignored), and enrolling an application finds the existing learner the same way.

## Update 128 – Graduation

- Run `supabase/migrations/20261223000128_graduation.sql` once.
- Academy → Graduation (Management):
  1. **Who is ready?** – per learner: attendance, KM / PM / WM hours, results still not yet competent, required documents and fees owing. Tick and approve; each graduate gets a certificate number (CNS-2026-0001 …). Learners who are not ready can only be approved with a reason, which is kept.
  2. **Graduates & certificates** – ceremony, attending, graduation fee paid, certificate being prepared → ready → collected (with who collected it). After the ceremony: Mark as graduated (learner file becomes Completed).
  3. **Ceremonies** – date, venue, graduation fee, notes.
  4. **Replacement certificates** – requests, fee, printed (new number), collected.
- Learners see “You are approved to graduate” with the ceremony, fee and certificate status in their portal.

### Updates 129 and 130 – Payment reminders page (email function v109)
- *Money & Stock → Payment reminders*:
  - **History per learner** shows every payment reminder (email, SMS, WhatsApp; automatic or sent by the office), whether it was delivered or opened, and the exact wording.
  - **Send a reminder** lets you choose a course or all students and type only the message. Learners with late fees get a school fees statement: each late month, its late fee, what was paid and still owing, and the total to pay now. Learners with only normal fees get the next payment. Everyone is asked to send proof of payment if they've already paid.
  - **Wording of automatic reminders** holds your own text for the two automatic emails (update 129).
- **SMS:** your message, the late months with their late fees, the total to pay now and the reference. Switch: *Communication → SMS → Payment reminders*.
- **WhatsApp:** template `cns_payment_reminder` (approve it in Meta). Switch: *Communication → WhatsApp → Payment reminders* (update 130).

### Update 131 – Expected school fees for the month (learners who have not started are not counted)
- *Finance → Monthly report* has a bar showing the **school fees expected** for the month.
  - "The month" is the month whose payment window opens on the 25th, with the 7th of the next month as the last day.
  - The bar shows how much is **paid**, how much is **still to come**, and how many learners have paid.
  - Late fees on that month and the outstanding amount from earlier months are shown underneath.
- Management only.

### Update 132 – No late fee if half is paid
- A learner who pays **at least half** of a month's school fees by the due day (the 7th) gets **no late fee** for that month. The rest of that month is still owed as a normal payment.
- Paying less than half by the 7th still adds the late fee (33%). So does a payment marked "late" by hand.
- The share can be changed in *Settings → Institution → "No late fee if at least (%) is paid"* (default 50).

### Update 133 – Funding & sponsors
- *Money & Stock → Funding & sponsors* (administrators), also linked from Leads.
- **Funding to apply for:** SETA, government and foundations, each with what it funds, who can apply, documents needed, the month it usually opens, its opening and closing dates, and a status (watching → open → preparing → applied → approved / not successful).
- **Companies to approach:** for example hospitals, care homes and mines, with the contact person, a follow-up date and a status (to contact → contacted → meeting → proposal sent → agreed).
- **Alerts in the bell for administrators:**
  - open now;
  - closing within 7 days;
  - opening within 14 days;
  - usually opens this month (check the website);
  - follow up today.
- Websites are not checked automatically. Type in the dates when a funder announces them.
- The page starts with a list: HWSETA, provincial Social Development and Health, mayoral bursaries, EPWP, foundations/CSI, employers and mines.

### Update 134 – Companies to approach, and the proposal letter
- *Funding & sponsors* now has a **Proposal letter** button (also on each company). It makes a "Sponsor a learner" letter on the letterhead with your saved signature. Choose the courses and the number of learners; the cost comes from the course fees. You can download it as a PDF, print it, or email it. Emailing from a company sets it to "Proposal sent", with a follow-up in 7 days.
- Update 134 adds companies to approach:
  - Northern Cape mines with Social and Labour Plans: Kumba, Petra Diamonds, Black Mountain;
  - private hospital groups;
  - Shoprite, VW and BMW (low chance; see the notes on each).

### Update 135 – Mines and SETAs, and the PDF statement
- **Payment reminders now attach a school fees statement PDF.** The letterhead lists each late month with its fee, late fee, paid and still owing, plus the total to pay now and the bank details. This works for both automatic and office-sent reminders. It needs email function **v110**. If the PDF can't be made, the email still goes without it.
- **Update 135 adds more funders:**
  - Northern Cape mines: SIOC Community Development Trust, Assmang Black Rock, South32 Hotazel, Tshipi é Ntle, Gamsberg, Ekapa, copper mines;
  - other SETAs and funds: MQA, Services SETA, LGSETA, ETDP SETA, National Skills Fund.

### Update 136 – More manganese mines
- Adds Mokala Manganese, Kudumane Manganese Resources (KMR), United Manganese of Kalahari (UMK) and Kalagadi Manganese (Hotazel / Kuruman) to *Companies to approach*.

### Update 137 – MySol Foundation
- Adds MySol Foundation (MySol Holdings & Logistics) to *Companies to approach*.

### Update 138 – Scheduled greeting emails
- Communication → New: "Send automatically later" saves the email; the daily 08:00 job sends it on that day (email function v113). Greeting emails end with "Kind regards, Christ Nursing Solution Team".

### Update 139 – School fees not due yet
- Learners registered for 2027 are put on hold automatically: no payment reminders (email, SMS, WhatsApp) until you press "Fees are now due" on Payment reminders → Not due yet (email function v114).

### Update 140 – How each payment was split
- On the learner's school fees: every payment (amount and date) with how it was split over the months, the late fee included and what is still owing on each month.
