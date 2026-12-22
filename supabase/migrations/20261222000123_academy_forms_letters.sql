-- =====================================================================
-- CNS-IMS · Migration 123 · Forms and letters CNS-F01 to CNS-F22
--   * form_templates.code    e.g. CNS-F07
--   * form_templates.fields  the boxes to fill in for that form
--   * form_templates.doc_type  'form' (learner signs) or 'letter' (printed on letterhead)
--   * Adds the 22 academy forms and letters (only those not there yet).
--   Placeholders in the text: {learner} {student_number} {id_number} {course} {class} {today} {details}
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.form_templates
  add column if not exists code text,
  add column if not exists fields jsonb not null default '[]'::jsonb,
  add column if not exists doc_type text not null default 'form';
alter table public.form_templates drop constraint if exists form_templates_doc_type_check;
alter table public.form_templates add constraint form_templates_doc_type_check check (doc_type in ('form', 'letter'));
create unique index if not exists form_templates_code_idx on public.form_templates (code) where code is not null;

-- The existing early departure form and written warning get their codes.
update public.form_templates set code = 'CNS-F04', title = 'Early Departure / Permission to Leave Form'
 where kind = 'early_departure' and code is null
   and id = (select id from public.form_templates where kind = 'early_departure' and code is null order by sort_order, created_at limit 1)
   and not exists (select 1 from public.form_templates where code = 'CNS-F04');
update public.form_templates set code = 'CNS-F06', title = 'Student Disciplinary Warning Form'
 where kind = 'warning' and code is null
   and id = (select id from public.form_templates where kind = 'warning' and code is null order by sort_order, created_at limit 1)
   and not exists (select 1 from public.form_templates where code = 'CNS-F06');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F01', 'other', 'form', $t$Student Re-registration Form$t$, $t$I, {learner} (ID / passport {id_number}), apply to re-register as a learner of Christ Nursing Solution Academy for the programme named above.
I confirm that:
- the personal and contact details on my learner file are correct, or I have given the office the changes;
- I accept the academy's terms and conditions, code of conduct and fee policy that apply at the date of re-registration;
- any outstanding fees from my previous registration must be settled or arranged with the office before re-registration is final;
- re-registration is subject to approval by Management.$t$, $t$[{"label": "Programme / course re-registering for", "type": "text", "required": true}, {"label": "Intake / class", "type": "text", "required": false}, {"label": "Reason for re-registering", "type": "textarea", "required": true}, {"label": "Previous student number (if different)", "type": "text", "required": false}]$t$::jsonb, 101
where not exists (select 1 from public.form_templates where code = 'CNS-F01');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F02', 'other', 'form', $t$Student Information Update Form$t$, $t$I, {learner}, student number {student_number}, ask the academy to update my learner file with the new details above.
I confirm that the new information is true and correct. I understand that the academy keeps and uses my personal information only for my studies and as required by law (POPIA), and that I must tell the office when my details change.$t$, $t$[{"label": "Information to update (e.g. phone, address, next of kin)", "type": "textarea", "required": true}, {"label": "New details", "type": "textarea", "required": true}, {"label": "Proof attached (if needed)", "type": "text", "required": false}]$t$::jsonb, 102
where not exists (select 1 from public.form_templates where code = 'CNS-F02');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F03', 'other', 'form', $t$Student Deregistration / Withdrawal Form$t$, $t$I, {learner}, student number {student_number}, give notice that I withdraw from the programme {course} with effect from the date above.
I understand that:
- fees owed up to the date of withdrawal remain payable, and the registration fee is non-refundable;
- academy property (student card, books, equipment) must be returned and I must complete the Student Clearance Form (CNS-F20);
- my results and records up to this date are kept as required by the QCTO and the law;
- if I want to return later, I must apply to re-register (CNS-F01).$t$, $t$[{"label": "Last day of attendance", "type": "date", "required": true}, {"label": "Reason for withdrawing", "type": "textarea", "required": true}, {"label": "Forwarding contact details", "type": "text", "required": false}]$t$::jsonb, 103
where not exists (select 1 from public.form_templates where code = 'CNS-F03');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F05', 'other', 'form', $t$Parent / Guardian Meeting with Management Form$t$, $t$This form records a meeting between Management and the parent / guardian of {learner} (student number {student_number}).
The matters discussed and the actions agreed are recorded above. All parties confirm that the record is a fair summary of the meeting. The learner's personal information is handled confidentially (POPIA).$t$, $t$[{"label": "Date of meeting", "type": "date", "required": true}, {"label": "Parent / guardian name", "type": "text", "required": true}, {"label": "Relationship to learner", "type": "text", "required": false}, {"label": "Parent / guardian phone", "type": "text", "required": false}, {"label": "Reason for the meeting", "type": "textarea", "required": true}, {"label": "Matters discussed", "type": "textarea", "required": true}, {"label": "Agreed actions and follow-up date", "type": "textarea", "required": false}]$t$::jsonb, 105
where not exists (select 1 from public.form_templates where code = 'CNS-F05');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F07', 'warning', 'form', $t$Final Written Warning Form$t$, $t$I, {learner}, acknowledge that I have received this FINAL WRITTEN WARNING for the misconduct described above, and that it has been explained to me.
I understand that:
- this final written warning stays on my learner file for 12 months;
- any further misconduct may lead to a disciplinary hearing, suspension or deregistration;
- signing this form confirms that I received the warning, not that I agree with it. I may give my side in writing to the office within 3 working days.$t$, $t$[{"label": "Date of the incident", "type": "date", "required": true}, {"label": "What happened", "type": "textarea", "required": true}, {"label": "Previous warnings (dates)", "type": "text", "required": false}, {"label": "What is expected from the learner", "type": "textarea", "required": false}]$t$::jsonb, 107
where not exists (select 1 from public.form_templates where code = 'CNS-F07');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F08', 'other', 'form', $t$Notice of Disciplinary Hearing$t$, $t$Dear {learner},
You are required to attend a disciplinary hearing on the date, time and venue above, about the alleged misconduct described.
Your rights:
- you may bring a fellow learner or a parent / guardian to support you;
- you may give your side of the matter, call witnesses and present evidence;
- you may ask for an interpreter;
- if you do not attend without a good reason, the hearing may continue without you.
Please confirm receipt of this notice by signing below.$t$, $t$[{"label": "Date of hearing", "type": "date", "required": true}, {"label": "Time", "type": "time", "required": true}, {"label": "Venue", "type": "text", "required": true}, {"label": "Charge(s) / alleged misconduct", "type": "textarea", "required": true}, {"label": "Chairperson", "type": "text", "required": false}]$t$::jsonb, 108
where not exists (select 1 from public.form_templates where code = 'CNS-F08');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F09', 'other', 'form', $t$Record of Disciplinary Hearing$t$, $t$This is the record of the disciplinary hearing of {learner}, student number {student_number}.
The learner was given the chance to answer the charge(s), present evidence and call witnesses. The finding and sanction are recorded above.
The learner may appeal the outcome in writing within 5 working days using the Student Appeal Form (CNS-F12). Signing confirms receipt of this record.$t$, $t$[{"label": "Date of hearing", "type": "date", "required": true}, {"label": "Chairperson", "type": "text", "required": true}, {"label": "Present", "type": "textarea", "required": false}, {"label": "Charge(s)", "type": "textarea", "required": true}, {"label": "Learner's response", "type": "textarea", "required": false}, {"label": "Evidence / witnesses", "type": "textarea", "required": false}, {"label": "Finding", "type": "textarea", "required": true}, {"label": "Sanction / outcome", "type": "textarea", "required": true}]$t$::jsonb, 109
where not exists (select 1 from public.form_templates where code = 'CNS-F09');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F10', 'other', 'form', $t$Student Incident / Misconduct Report$t$, $t$This report records an incident involving {learner}, student number {student_number}.
The details above are a true account of what was observed or reported. The learner has been informed of the report and may add their own statement. Further action, if any, will follow the academy's disciplinary procedure.$t$, $t$[{"label": "Date of incident", "type": "date", "required": true}, {"label": "Time", "type": "time", "required": false}, {"label": "Place", "type": "text", "required": true}, {"label": "What happened", "type": "textarea", "required": true}, {"label": "People involved / witnesses", "type": "textarea", "required": false}, {"label": "Action taken", "type": "textarea", "required": false}, {"label": "Reported by", "type": "text", "required": false}]$t$::jsonb, 110
where not exists (select 1 from public.form_templates where code = 'CNS-F10');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F11', 'other', 'form', $t$Student Grievance / Complaint Form$t$, $t$I, {learner}, student number {student_number}, lodge the grievance / complaint above.
I understand that:
- the academy will treat my complaint confidentially and fairly;
- I will receive feedback within 10 working days;
- I will not be victimised for lodging a genuine complaint.$t$, $t$[{"label": "Date", "type": "date", "required": true}, {"label": "Complaint about (person / matter)", "type": "text", "required": true}, {"label": "Details of the grievance", "type": "textarea", "required": true}, {"label": "What outcome do you want?", "type": "textarea", "required": false}]$t$::jsonb, 111
where not exists (select 1 from public.form_templates where code = 'CNS-F11');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F12', 'other', 'form', $t$Student Appeal Form$t$, $t$I, {learner}, student number {student_number}, appeal against the decision above.
I understand that:
- an appeal must be lodged within 5 working days of the decision;
- the appeal will be considered by a person not involved in the original decision;
- the outcome of the appeal is final within the academy.$t$, $t$[{"label": "Decision being appealed (e.g. assessment result, disciplinary outcome)", "type": "text", "required": true}, {"label": "Date of the decision", "type": "date", "required": true}, {"label": "Grounds for the appeal", "type": "textarea", "required": true}, {"label": "Supporting documents attached", "type": "text", "required": false}]$t$::jsonb, 112
where not exists (select 1 from public.form_templates where code = 'CNS-F12');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F13', 'other', 'form', $t$Absence Explanation Form$t$, $t$I, {learner}, student number {student_number}, explain my absence on the date(s) above.
I understand that:
- missed classes count towards my attendance and required hours;
- I am responsible for catching up on missed work and assessments;
- absence without a valid reason and proof may lead to disciplinary action.$t$, $t$[{"label": "Date(s) absent", "type": "text", "required": true}, {"label": "Reason for absence", "type": "textarea", "required": true}, {"label": "Proof attached (e.g. medical certificate)", "type": "text", "required": false}]$t$::jsonb, 113
where not exists (select 1 from public.form_templates where code = 'CNS-F13');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F14', 'other', 'form', $t$Practical Attendance / Placement Record$t$, $t$This record confirms the practical placement and hours of {learner}, student number {student_number}, programme {course}.
The learner and the supervisor confirm that the hours and details above are true and correct.$t$, $t$[{"label": "Facility / placement site", "type": "text", "required": true}, {"label": "Unit / ward", "type": "text", "required": false}, {"label": "Start date", "type": "date", "required": true}, {"label": "End date", "type": "date", "required": false}, {"label": "Hours completed", "type": "text", "required": true}, {"label": "Supervisor / mentor name", "type": "text", "required": true}, {"label": "Supervisor comments", "type": "textarea", "required": false}]$t$::jsonb, 114
where not exists (select 1 from public.form_templates where code = 'CNS-F14');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F15', 'other', 'form', $t$Assessment / Reassessment Request Form$t$, $t$I, {learner}, student number {student_number}, request the (re)assessment above.
I understand that:
- reassessment is subject to approval and the academy's assessment policy;
- a reassessment fee may apply;
- I will be told the date and venue of the (re)assessment.$t$, $t$[{"label": "Module / assessment", "type": "text", "required": true}, {"label": "Request type (assessment / reassessment)", "type": "text", "required": true}, {"label": "Reason", "type": "textarea", "required": true}, {"label": "Original assessment date", "type": "date", "required": false}]$t$::jsonb, 115
where not exists (select 1 from public.form_templates where code = 'CNS-F15');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F16', 'other', 'form', $t$Student Document / Certificate Collection Form$t$, $t$I confirm that the document(s) above for {learner}, student number {student_number}, were collected on the date above.
If collected on the learner's behalf, a signed letter of authority and a copy of both IDs were handed in.$t$, $t$[{"label": "Document(s) collected", "type": "textarea", "required": true}, {"label": "Collected by (if not the learner): name and ID", "type": "text", "required": false}, {"label": "Date collected", "type": "date", "required": true}]$t$::jsonb, 116
where not exists (select 1 from public.form_templates where code = 'CNS-F16');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F17', 'other', 'form', $t$Fee Arrangement Request Form$t$, $t$I, {learner}, student number {student_number}, ask for the fee arrangement above.
I understand that:
- the arrangement is only valid once approved in writing by Management;
- if I miss a payment under the arrangement, the full outstanding amount becomes payable and late penalties may apply;
- payments must use my name and surname as the reference.$t$, $t$[{"label": "Amount outstanding (R)", "type": "text", "required": true}, {"label": "Proposed payment arrangement", "type": "textarea", "required": true}, {"label": "First payment date", "type": "date", "required": true}, {"label": "Reason for the request", "type": "textarea", "required": false}]$t$::jsonb, 117
where not exists (select 1 from public.form_templates where code = 'CNS-F17');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F18', 'other', 'form', $t$Student Handbook Acknowledgement Form$t$, $t$I, {learner}, student number {student_number}, confirm that I received the Christ Nursing Solution Academy student handbook and that its contents were explained to me, including the code of conduct, attendance, assessment, fee, disciplinary, grievance and appeal policies.
I agree to follow the rules and policies in the handbook.$t$, $t$[{"label": "Handbook version / year", "type": "text", "required": false}]$t$::jsonb, 118
where not exists (select 1 from public.form_templates where code = 'CNS-F18');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F19', 'other', 'form', $t$Student Property / Equipment Report$t$, $t$This form records the academy property or equipment above for {learner}, student number {student_number}.
I understand that I am responsible for academy property issued to me and that the cost of lost or damaged items may be charged to my account.$t$, $t$[{"label": "Item(s)", "type": "textarea", "required": true}, {"label": "Report type (issued / returned / lost / damaged)", "type": "text", "required": true}, {"label": "Condition / details", "type": "textarea", "required": false}, {"label": "Date", "type": "date", "required": true}]$t$::jsonb, 119
where not exists (select 1 from public.form_templates where code = 'CNS-F19');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F20', 'other', 'form', $t$Student Clearance Form$t$, $t$This form confirms the clearance of {learner}, student number {student_number}, programme {course}.
Results, certificates and records are released only once the learner is fully cleared.$t$, $t$[{"label": "Reason for clearance (completion / withdrawal)", "type": "text", "required": true}, {"label": "Finance \u2013 fees settled (yes / no, amount)", "type": "text", "required": true}, {"label": "Library / books returned", "type": "text", "required": false}, {"label": "Equipment / uniform items returned", "type": "text", "required": false}, {"label": "Student card returned", "type": "text", "required": false}, {"label": "Practical logbook / records handed in", "type": "text", "required": false}]$t$::jsonb, 120
where not exists (select 1 from public.form_templates where code = 'CNS-F20');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F21', 'other', 'letter', $t$Recommendation Letter$t$, $t$To whom it may concern,

RECOMMENDATION: {learner} (ID / passport {id_number})

This letter confirms that {learner}, student number {student_number}, is a learner of Christ Nursing Solution Academy in the programme {course}.

During the learner's studies with us, the learner showed commitment, a good attitude and respect towards staff, fellow learners, patients and clients.

We recommend the learner for the purpose stated above. Please contact the academy if you need more information.

{details}

Yours faithfully$t$, $t$[{"label": "Addressed to (organisation / person)", "type": "text", "required": false}, {"label": "Purpose (e.g. employment, further studies)", "type": "text", "required": true}, {"label": "Strengths and conduct to mention", "type": "textarea", "required": false}]$t$::jsonb, 121
where not exists (select 1 from public.form_templates where code = 'CNS-F21');

insert into public.form_templates (code, kind, doc_type, title, body, fields, sort_order)
select 'CNS-F22', 'other', 'letter', $t$Practical Placement Request$t$, $t$Dear Sir / Madam,

REQUEST FOR PRACTICAL PLACEMENT: {learner} (student number {student_number})

Christ Nursing Solution Academy kindly requests a practical / workplace placement at your facility for our learner {learner}, who is registered for the programme {course}.

The practical training is a requirement of the programme. The learner will be supervised and assessed according to the programme's practical requirements and will follow your facility's rules, uniform and confidentiality requirements.

We would appreciate your favourable consideration. Please contact the academy for any further information.

{details}

Yours faithfully$t$, $t$[{"label": "Facility / organisation", "type": "text", "required": true}, {"label": "Addressed to (manager / matron)", "type": "text", "required": false}, {"label": "Requested start date", "type": "date", "required": true}, {"label": "Requested end date", "type": "date", "required": false}, {"label": "Hours / shifts required", "type": "text", "required": false}]$t$::jsonb, 122
where not exists (select 1 from public.form_templates where code = 'CNS-F22');

update public.form_templates set sort_order = 100 + right(code, 2)::int where code like 'CNS-F__';

notify pgrst, 'reload schema';

select code, title, doc_type from public.form_templates order by sort_order, title;
