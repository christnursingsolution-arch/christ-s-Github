-- =====================================================================
-- CNS-IMS · Timetable import · Social Auxiliary Work 2026 (2026-27)
-- Puts every day from the timetable PDF (18 Aug 2026 – 24 Nov 2027)
-- on the timetable of the Social Auxiliary Work 2026 class.
--   * Knowledge modules (KM01-KM03): 09:00-15:00, as in the PDF
--   * Work experience modules (WM01-WM04): practical days, as in the PDF
-- Safe to run again: it first removes what an earlier run added.
-- If you have more than one matching class, set the name below.
-- =====================================================================
do $$
declare
  _name_like text := '%auxiliary%2026%';   -- change if your class has another name
  _group uuid;
  _n int;
begin
  select count(*) into _n from public.learner_groups g
    left join public.qualifications q on q.id = g.qualification_id
   where g.name ilike _name_like
      or (coalesce(q.title, '') ilike '%auxiliary%' and (g.name ilike '%2026%' or extract(year from g.start_date) = 2026));
  if _n = 0 then
    raise exception 'No class found for Social Auxiliary Work 2026. Create the class first (System Settings -> Classes & intakes), with 2026 in its name, then run this again.';
  elsif _n > 1 then
    raise exception 'More than one Social Auxiliary Work 2026 class was found: %. Put the exact class name in _name_like at the top and run again.',
      (select string_agg(g.name, ', ') from public.learner_groups g left join public.qualifications q on q.id = g.qualification_id
        where g.name ilike _name_like or (coalesce(q.title, '') ilike '%auxiliary%' and (g.name ilike '%2026%' or extract(year from g.start_date) = 2026)));
  end if;
  select g.id into _group from public.learner_groups g
    left join public.qualifications q on q.id = g.qualification_id
   where g.name ilike _name_like
      or (coalesce(q.title, '') ilike '%auxiliary%' and (g.name ilike '%2026%' or extract(year from g.start_date) = 2026));

  delete from public.timetable_events where group_id = _group
     and event_date between '2026-08-18' and '2027-11-24' and title ~ '^(KM0[0-9] |WM0[0-9]|WE0[0-9])';

  insert into public.timetable_events (group_id, event_date, start_time, end_time, title, kind, venue, notes)
  select _group, v.d, v.s, v.e, v.t, v.k, v.v, v.n from (values
  ('2026-08-18'::date, '09:00'::time, '15:00'::time, 'KM01 KT0101: Identify the roles and responsibilities of SAW in the context of various models for the delivery of social services in communities', 'event', null, 'Fundamental definitions and principles associated with social work · Theory: Pg 07 to 11'),
  ('2026-08-19'::date, '09:00'::time, '15:00'::time, 'KM01 KT0102: Define the concept of Social Auxiliary work', 'event', null, 'Fundamental definitions and principles associated with social work · Theory: Pg 11 to 17'),
  ('2026-08-25'::date, '09:00'::time, '15:00'::time, 'KM01 KT0103: Describe and debate the underpinning values and ethics associated with Social Work', 'event', null, 'Fundamental definitions and principles associated with social work · Theory: Pg 18 to 30'),
  ('2026-08-26'::date, '09:00'::time, '15:00'::time, 'KM01 KT0103: Describe and debate the underpinning values and ethics associated with Social Work', 'event', null, 'Fundamental definitions and principles associated with social work · Theory: Pg 18 to 30'),
  ('2026-09-02'::date, '09:00'::time, '15:00'::time, 'KM01 KT0104: Explain the definitions of Social work', 'event', null, 'Fundamental definitions and principles associated with social work · Theory: Pg 31 to 40'),
  ('2026-09-03'::date, '09:00'::time, '15:00'::time, 'KM01 KT0104: Explain the definitions of Social work', 'event', null, 'Fundamental definitions and principles associated with social work · Theory: Pg 31 to 40'),
  ('2026-09-08'::date, '09:00'::time, '15:00'::time, 'KM01 KT0210: Describe and debate the different approaches to social welfare', 'event', null, 'History of social work and saw in south africa · Theory: Pg 50 to 58'),
  ('2026-09-09'::date, '09:00'::time, '15:00'::time, 'KM01 KT0202: Explain the history and evolution of social work within a global, regional and national context', 'event', null, 'History of social work and saw in south africa · Theory: Pg 59 to 64'),
  ('2026-09-15'::date, '09:00'::time, '15:00'::time, 'KM01 KT0203 + KT0204: Explain the context and role of social service qualifications', 'event', null, 'History of social work and saw in south africa · Theory: Pg 65 to 68; Pg 69 to 74'),
  ('2026-09-16'::date, '09:00'::time, '15:00'::time, 'KM01 KT0205: Describe the development of social work in South Africa and evaluate it against current social needs in the country', 'event', null, 'History of social work and saw in south africa · Theory: Pg 75 to 88'),
  ('2026-09-22'::date, '09:00'::time, '15:00'::time, 'KM01 KT0205: Describe the development of social work in South Africa and evaluate it against current social needs in the country', 'event', null, 'History of social work and saw in south africa · Theory: Pg 75 to 88'),
  ('2026-09-23'::date, '09:00'::time, '15:00'::time, 'KM01 KT0301: Identify different components of the White paper for Social welfare services including the various vulnerable groups indicated in the document', 'event', null, 'Purpose and application principles of legislation relevant to social work in south africa · Theory: Pg 102 to 104'),
  ('2026-09-29'::date, '09:00'::time, '15:00'::time, 'KM01 KT0302 + KT0303: Describe the generic legislative framework that regulates social work globally', 'event', null, 'Purpose and application principles of legislation relevant to social work in south africa · Theory: Pg 105 to 107; Pg 108 to 109'),
  ('2026-09-30'::date, '09:00'::time, '15:00'::time, 'KM01 KT0304: Identify the specific regulatory requirements that guide and regulate SAW in South Africa', 'event', null, 'Purpose and application principles of legislation relevant to social work in south africa · Theory: Pg 110 to 118'),
  ('2026-10-06'::date, '09:00'::time, '15:00'::time, 'KM01 KT0305: Describe the South African Judicial system with specific reference to how it impacts on service delivery of social services', 'event', null, 'Purpose and application principles of legislation relevant to social work in south africa · Theory: Pg 119 to 131'),
  ('2026-10-07'::date, '09:00'::time, '15:00'::time, 'KM01 KT0305: Describe the South African Judicial system with specific reference to how it impacts on service delivery of social services', 'event', null, 'Purpose and application principles of legislation relevant to social work in south africa · Theory: Pg 119 to 131'),
  ('2026-10-13'::date, '09:00'::time, '15:00'::time, 'KM01 KT0306: Describe the process for developing and approving social welfare policies and explain the roles of the various stakeholders in the process', 'event', null, 'Purpose and application principles of legislation relevant to social work in south africa · Theory: Pg 132 to 135'),
  ('2026-10-14'::date, '09:00'::time, '15:00'::time, 'KM01 KT0307 + KT0308: Explain the operating principles of the key international organizations that promote the global delivery of quality social', 'event', null, 'Purpose and application principles of legislation relevant to social work in south africa · Theory: Pg 135 to 138; Pg 138 to 141'),
  ('2026-10-20'::date, '09:00'::time, '15:00'::time, 'KM01 KT0309: Identify relevant labor legislation that affects people in the workplace Describe the relationship between social work and the workplace and ide…', 'event', null, 'Purpose and application principles of legislation relevant to social work in south africa · Theory: Pg 141 to 144'),
  ('2026-10-21'::date, '09:00'::time, '15:00'::time, 'KM01 KT0401: Explain the social nature of people and describe why social contact and status is important to people', 'event', null, 'Factors that impact on the lives and social status of groups and individuals · Theory: Pg 157 to 161'),
  ('2026-10-27'::date, '09:00'::time, '15:00'::time, 'KM01 KT0402: Define groups and indicate the roles that groups play in societies', 'event', null, 'Factors that impact on the lives and social status of groups and individuals · Theory: Pg 161 to 165'),
  ('2026-10-28'::date, '09:00'::time, '15:00'::time, 'KM01 KT0403: Describe the basic needs of people and indicate how these needs are met through participation In various group activities in society', 'event', null, 'Factors that impact on the lives and social status of groups and individuals · Theory: Pg 165 to 170'),
  ('2026-11-03'::date, '09:00'::time, '15:00'::time, 'KM01 KT0404: Give examples of the impact of culture on group dynamics in societies', 'event', null, 'Factors that impact on the lives and social status of groups and individuals · Theory: Pg 170 to 173'),
  ('2026-11-04'::date, '09:00'::time, '15:00'::time, 'KM01 KT0405 + KT0406: Explain the concept of civil society and give examples of the role of civil society in dealing with social injustices', 'event', null, 'Factors that impact on the lives and social status of groups and individuals · Theory: Pg 174 to 176; Pg 177 to 194'),
  ('2026-11-10'::date, '09:00'::time, '15:00'::time, 'KM01 KT0407: Explain the concept of building social cohesion through capitalizing on the diversity of society', 'event', null, 'Factors that impact on the lives and social status of groups and individuals · Theory: Pg 194 to 200'),
  ('2026-11-11'::date, '09:00'::time, '15:00'::time, 'KM01 KT0408: Describe the importance of building and maintaining positive relationships during the various developmental stages of the human being', 'event', null, 'Factors that impact on the lives and social status of groups and individuals · Theory: Pg 200 to 207'),
  ('2026-11-17'::date, '09:00'::time, '15:00'::time, 'KM01 KT0501: (1) Explain the concept of social issues and identify issues that are prevalent in the South African context approach on social conditions', 'event', null, 'Key social issues and approaches to deal with them · Theory: Pg 221 to 230'),
  ('2026-11-18'::date, '09:00'::time, '15:00'::time, 'KM01 KT0501 + KT0502: (1) Explain the concept of social issues and identify issues that are prevalent in the South African context approach on social conditions', 'event', null, 'Key social issues and approaches to deal with them · Theory: Pg 231 to 236; Pg 236 to 241'),
  ('2026-11-24'::date, '09:00'::time, '15:00'::time, 'KM01 KT0503: Identify and explain the key processes for the development and execution of the National Development plan', 'event', null, 'Key social issues and approaches to deal with them · Theory: Pg 246 to 251'),
  ('2026-11-25'::date, '09:00'::time, '15:00'::time, 'KM01 KT0504: Describe the key elements of the development plan', 'event', null, 'Key social issues and approaches to deal with them'),
  ('2026-12-01'::date, '09:00'::time, '15:00'::time, 'KM01 KT0601: Define ethics and indicate the importance of ethical behavior within the social work context', 'event', null, 'Ethical behavior and conduct within a social services content · Theory: Pg 259 to 278'),
  ('2026-12-02'::date, '09:00'::time, '15:00'::time, 'KM01 KT0602 + KT0603: Explain the impact of ethical conduct and the potential consequences of unethical behavior', 'event', null, 'Ethical behavior and conduct within a social services content'),
  ('2026-12-08'::date, '09:00'::time, '15:00'::time, 'KM02 KT0101: Describe what community development means and what the objectives are', 'event', null, 'Concepts and principles of community development in a developing society · Theory: Pg 8 to 32'),
  ('2026-12-09'::date, '09:00'::time, '15:00'::time, 'KM02 KT0101: Describe what community development means and what the objectives are', 'event', null, 'Concepts and principles of community development in a developing society · Theory: Pg 8 to 32'),
  ('2026-12-15'::date, '09:00'::time, '15:00'::time, 'KM02 KT0102: Explain the different approaches to community development and show how they are applied in South Africa', 'event', null, 'Concepts and principles of community development in a developing society · Theory: Pg 33 to 47'),
  ('2027-01-12'::date, '09:00'::time, '15:00'::time, 'KM02 KT0102: Explain the different approaches to community development and show how they are applied in South Africa', 'event', null, 'Concepts and principles of community development in a developing society · Theory: Pg 33 to 47'),
  ('2027-01-13'::date, '09:00'::time, '15:00'::time, 'KM02 KT0103 + KT0104: Give a brief overview of the history and evolution of the concept of community development', 'event', null, 'Concepts and principles of community development in a developing society · Theory: Pg 48 to 51; Pg 52 to 54'),
  ('2027-01-19'::date, '09:00'::time, '15:00'::time, 'KM02 KT0105 + KT0106: Identify the interface between the various community involvement disciplines', 'event', null, 'Concepts and principles of community development in a developing society · Theory: Pg 55 to 58; Pg 59 to 64'),
  ('2027-01-20'::date, '09:00'::time, '15:00'::time, 'KM02 KT0107: Explain the developmental approach that is being implemented in South Africa', 'event', null, 'Concepts and principles of community development in a developing society'),
  ('2027-01-26'::date, '09:00'::time, '15:00'::time, 'KM02 KT0108: Identify and explain the key processes for the development and execution of the NDP', 'event', null, 'Concepts and principles of community development in a developing society · Theory: Pg 71 to 76'),
  ('2027-01-27'::date, '09:00'::time, '15:00'::time, 'KM02 KT0109: Describe the key elements of the NDP', 'event', null, 'Concepts and principles of community development in a developing society · Theory: Pg 77 to 90'),
  ('2027-02-02'::date, '09:00'::time, '15:00'::time, 'KM02 KT0201: Describe the need for effective administration when doing social work and describe the consequences of no adherence to effective administration…', 'event', null, 'Principles of effective administration applicable to conducting social work · Theory: Pg 91 to 99'),
  ('2027-02-03'::date, '09:00'::time, '15:00'::time, 'KM02 KT0202: Explain the principles of confidentiality and access to information', 'event', null, 'Principles of effective administration applicable to conducting social work · Theory: Pg 99 to 104'),
  ('2027-02-09'::date, '09:00'::time, '15:00'::time, 'KM02 KT0203: Demonstrate the application of sound administrative principles for the establishment and maintenance of record keeping systems', 'event', null, 'Principles of effective administration applicable to conducting social work · Theory: Pg 105 to 112'),
  ('2027-02-10'::date, '09:00'::time, '15:00'::time, 'KM02 KT0203: Demonstrate the application of sound administrative principles for the establishment and maintenance of record keeping systems', 'event', null, 'Principles of effective administration applicable to conducting social work · Theory: Pg 105 to 112'),
  ('2027-02-16'::date, '09:00'::time, '15:00'::time, 'KM02 KT0204: Identify and debate the principles for collecting and retaining data from digital devices and social media', 'event', null, 'Principles of effective administration applicable to conducting social work · Theory: Pg 112 to 119'),
  ('2027-02-17'::date, '09:00'::time, '15:00'::time, 'KM02 KT0204: Identify and debate the principles for collecting and retaining data from digital devices and social media', 'event', null, 'Principles of effective administration applicable to conducting social work · Theory: Pg 112 to 119'),
  ('2027-02-23'::date, '09:00'::time, '15:00'::time, 'KM02 KT0301: Explain what research is and describe the various forms of research applicable to social sciences', 'event', null, 'Concepts and principles of social research · Theory: Pg 128 to 141'),
  ('2027-02-24'::date, '09:00'::time, '15:00'::time, 'KM02 KT0301: Explain what research is and describe the various forms of research applicable to social sciences', 'event', null, 'Concepts and principles of social research · Theory: Pg 128 to 141'),
  ('2027-03-02'::date, '09:00'::time, '15:00'::time, 'KM02 KT0302: Identify the key process steps for conducting social research', 'event', null, 'Concepts and principles of social research · Theory: Pg 142 to 149'),
  ('2027-03-03'::date, '09:00'::time, '15:00'::time, 'KM02 KT0303: Explain the key principles for collecting research data within social settings', 'event', null, 'Concepts and principles of social research · Theory: Pg 150 to 156'),
  ('2027-03-09'::date, '09:00'::time, '15:00'::time, 'KM02 KT0304: Describe the requirements of ethical conduct during data collection', 'event', null, 'Concepts and principles of social research · Theory: Pg157 to 161'),
  ('2027-03-10'::date, '09:00'::time, '15:00'::time, 'KM02 KT0305: Demonstrate the ability to develop basic data collection reports that can be used for future analysis', 'event', null, 'Concepts and principles of social research · Theory: Pg 162 to 169'),
  ('2027-03-16'::date, '09:00'::time, '15:00'::time, 'KM02 KT0401: (1) Understanding the concept of social group work', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 180 to 191'),
  ('2027-03-17'::date, '09:00'::time, '15:00'::time, 'KM02 KT0401: (1) Understanding the concept of social group work', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 192 to 195'),
  ('2027-03-23'::date, '09:00'::time, '15:00'::time, 'KM02 KT0402: Explain the concept of processes relevant to facilitating results through and with groups', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 196 to 199'),
  ('2027-03-24'::date, '09:00'::time, '15:00'::time, 'KM02 KT0402 + KT0403: Explain the concept of processes relevant to facilitating results through and with groups', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 196 to 199; Pg 199 to 203'),
  ('2027-03-31'::date, '09:00'::time, '15:00'::time, 'KM02 KT0404: Site examples of effective group processes', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 204 to 207'),
  ('2027-04-06'::date, '09:00'::time, '15:00'::time, 'KM02 KT0501: Explain what counseling is and indicate limitations for conducting counseling', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 217 to 219'),
  ('2027-04-07'::date, '09:00'::time, '15:00'::time, 'KM02 KT0502: Describe the counseling process and indicate the key interpersonal steps and behaviors relevant to each of the counseling steps', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 219 to 224'),
  ('2027-04-13'::date, '09:00'::time, '15:00'::time, 'KM02 KT0503: Describe the role of the social auxiliary work during the counseling process', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 225'),
  ('2027-04-14'::date, '09:00'::time, '15:00'::time, 'KM02 KT0504: Indicate the potential pitfalls of getting involved in counseling from a personal, professional, ethical and legal standpoint', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 226 to 229'),
  ('2027-04-20'::date, '09:00'::time, '15:00'::time, 'KM02 KT0505: Describe the various key approaches to counseling and indicate how each of these approaches impacts on the role of the person executing social a…', 'event', null, 'Principles and techniques for facilitating group processes · Theory: Pg 230 to 243'),
  ('2027-04-21'::date, '09:00'::time, '15:00'::time, 'KM03 KT0101: Define communication and describe a typical communication model indicating the importance of the various components of the model', 'event', null, 'Concepts and principles of effective one on one and group communication · Theory: Pg 7 to 14'),
  ('2027-04-28'::date, '09:00'::time, '15:00'::time, 'KM03 KT0102: Identify the personal attributes required to ensure effective communication', 'event', null, 'Concepts and principles of effective one on one and group communication · Theory: Pg 15 to 16'),
  ('2027-05-04'::date, '09:00'::time, '15:00'::time, 'KM03 KT0103: Describe the process to deal with a range of communication situations', 'event', null, 'Concepts and principles of effective one on one and group communication · Theory: Pg 16 to 34'),
  ('2027-05-05'::date, '09:00'::time, '15:00'::time, 'KM03 KT0104: Demonstrate the ability to use a range of communication behaviors relevant to various communication situations', 'event', null, 'Concepts and principles of effective one on one and group communication · Theory: Pg 35 to 39'),
  ('2027-05-11'::date, '09:00'::time, '15:00'::time, 'KM03 KT0104: Demonstrate the ability to use a range of communication behaviors relevant to various communication situations', 'event', null, 'Concepts and principles of effective one on one and group communication · Theory: Pg 35 to 39'),
  ('2027-05-12'::date, '09:00'::time, '15:00'::time, 'KM03 KT0201: Explain what conflict is and give examples of how conflict manifests itself in individual and group situations', 'event', null, 'Principles of identifying and managing group and individual conflict · Theory: Pg 49 to 52'),
  ('2027-05-18'::date, '09:00'::time, '15:00'::time, 'KM03 KT0202: Describe the causes of conflict indicating what can be done to prevent potential conflict from erupting into actual conflict', 'event', null, 'Principles of identifying and managing group and individual conflict · Theory: Pg 54 to 62'),
  ('2027-05-19'::date, '09:00'::time, '15:00'::time, 'KM03 KT0203: Describe the typical processes for identifying and dealing with conflict', 'event', null, 'Principles of identifying and managing group and individual conflict · Theory: Pg 63 to 64'),
  ('2027-05-25'::date, '09:00'::time, '15:00'::time, 'KM03 KT020: Explain and debate the long term helping processes required to manage and prevent conflict situations from occurring in various contexts', 'event', null, 'Principles of identifying and managing group and individual conflict · Theory: Pg 65 to 75'),
  ('2027-05-26'::date, '09:00'::time, '15:00'::time, 'KM03 KT020: Explain and debate the long term helping processes required to manage and prevent conflict situations from occurring in various contexts', 'event', null, 'Principles of identifying and managing group and individual conflict · Theory: Pg 65 to 75'),
  ('2027-06-01'::date, '09:00'::time, '15:00'::time, 'KM03 KT0301: Define what a problem is and indicate the different kind of problems that require resolution', 'event', null, 'Concepts and principles of problem solving and decision making · Theory: Pg 85 to 87'),
  ('2027-06-02'::date, '09:00'::time, '15:00'::time, 'KM03 KT0301: Define what a problem is and indicate the different kind of problems that require resolution', 'event', null, 'Concepts and principles of problem solving and decision making · Theory: Pg 85 to 87'),
  ('2027-06-08'::date, '09:00'::time, '15:00'::time, 'KM03 KT0302: Explain the concept of process thinking and indicate how this applies in problem solving', 'event', null, 'Concepts and principles of problem solving and decision making · Theory: Pg 88 to 93'),
  ('2027-06-09'::date, '09:00'::time, '15:00'::time, 'KM03 KT0303: Describe the process that should be used to categorize and prioritize issues', 'event', null, 'Concepts and principles of problem solving and decision making · Theory: Pg 94 to 97'),
  ('2027-06-15'::date, '09:00'::time, '15:00'::time, 'KM03 KT0304: Identify and describe the typical stages and steps in problem solving', 'event', null, 'Concepts and principles of problem solving and decision making · Theory: Pg 98 to 103'),
  ('2027-06-22'::date, '09:00'::time, '15:00'::time, 'KM03 KT0401: Describe what is meant by personal wellness and state the importance of optimizing personal wellness', 'event', null, 'Principles of personal wellness and professionalism · Theory: Pg 112 to 116'),
  ('2027-06-23'::date, '09:00'::time, '15:00'::time, 'KM03 KT0402: Identify and explain the key strategies for developing personal wellness', 'event', null, 'Principles of personal wellness and professionalism · Theory: Pg 118 to 129'),
  ('2027-06-29'::date, '09:00'::time, '15:00'::time, 'KM03 KT0501: Explain the definition of management and leadership', 'event', null, 'Concepts and principles of working in a team and being supervised · Theory: Pg 138 to 139'),
  ('2027-06-30'::date, '09:00'::time, '15:00'::time, 'KM03 KT0502 + KT0503: Describe the key management processes and associated activities', 'event', null, 'Concepts and principles of working in a team and being supervised · Theory: Pg 140 to 142; Pg 143 to 149'),
  ('2027-07-06'::date, '09:00'::time, '15:00'::time, 'KM03 KT0504: Describe the role of a supervisor', 'event', null, 'Concepts and principles of working in a team and being supervised'),
  ('2027-07-07'::date, '09:00'::time, '15:00'::time, 'KM03 KT0505 + KT0506: Explain what a team is and what the difference between a team and a group', 'event', null, 'Concepts and principles of working in a team and being supervised · Theory: Pg 150 to 152'),
  ('2027-07-13'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-07-14'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-07-15'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-07-20'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-07-21'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-07-22'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-07-27'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-07-28'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-07-29'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-03'::date, '08:00'::time, '15:00'::time, 'WM02WE01: Establish a few non therapeutic social groups', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-04'::date, '08:00'::time, '15:00'::time, 'WE02WM02: Facilitate group work sessions for different purposes', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-05'::date, '08:00'::time, '15:00'::time, 'WE02WM02: Facilitate group work sessions for different purposes', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-10'::date, '08:00'::time, '15:00'::time, 'WE02WM02: Facilitate group work sessions for different purposes (incl. group supervision & POE)', 'practical', 'ELIZABETH CONRADIE SCHOOL', 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-08-12'::date, '08:00'::time, '15:00'::time, 'WM02WE03: Evaluate group work processes', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-17'::date, '08:00'::time, '15:00'::time, 'WM02WE03: Evaluate group work processes', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-18'::date, '08:00'::time, '15:00'::time, 'WM02WE03: Evaluate group work processes (incl. group supervision & POE)', 'practical', 'ELIZABETH CONRADIE SCHOOL', 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-08-19'::date, '08:00'::time, '15:00'::time, 'WM02WE03: Evaluate group work processes', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-24'::date, '08:00'::time, '15:00'::time, 'WM02WE03: Evaluate group work processes', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-25'::date, '08:00'::time, '15:00'::time, 'WM02WE03: Evaluate group work processes', 'practical', 'ELIZABETH CONRADIE SCHOOL', null),
  ('2027-08-26'::date, '08:00'::time, '15:00'::time, 'WM02WE03: Evaluate group work processes (incl. group supervision & POE)', 'practical', 'ELIZABETH CONRADIE SCHOOL', 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-09-01'::date, '08:00'::time, '16:00'::time, 'WM01WE01: Conduct at least 20 intake interviews', 'practical', null, null),
  ('2027-09-02'::date, '08:00'::time, '16:00'::time, 'WM01WE01: Conduct at least 20 intake interviews', 'practical', null, null),
  ('2027-09-06'::date, '08:00'::time, '16:00'::time, 'WM01WE01: Conduct at least 20 intake interviews (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-09-07'::date, '08:00'::time, '16:00'::time, 'WM01WE02: Monitor individual and family cases and conduct follow up interviews', 'practical', null, null),
  ('2027-09-08'::date, '08:00'::time, '16:00'::time, 'WM01WE02: Monitor individual and family cases and conduct follow up interviews', 'practical', null, null),
  ('2027-09-09'::date, '08:00'::time, '16:00'::time, 'WM01WE02: Monitor individual and family cases and conduct follow up interviews', 'practical', null, null),
  ('2027-09-13'::date, '08:00'::time, '16:00'::time, 'WM01WE02: Monitor individual and family cases and conduct follow up interviews (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-09-14'::date, '08:00'::time, '16:00'::time, 'WM01WE02: Monitor individual and family cases and conduct follow up interviews', 'practical', null, null),
  ('2027-09-15'::date, '08:00'::time, '16:00'::time, 'WM01WE02: Monitor individual and family cases and conduct follow up interviews', 'practical', null, null),
  ('2027-09-16'::date, '08:00'::time, '16:00'::time, 'WM01WE02: Monitor individual and family cases and conduct follow up interviews', 'practical', null, null),
  ('2027-09-20'::date, '08:00'::time, '16:00'::time, 'WM01WE02: Monitor individual and family cases and conduct follow up interviews (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-09-21'::date, '08:00'::time, '16:00'::time, 'WM01WE03: Establish and maintain productive relationships with governmental and non-governmental service providers', 'practical', null, null),
  ('2027-09-22'::date, '08:00'::time, '16:00'::time, 'WM01WE03: Establish and maintain productive relationships with governmental and non-governmental service providers', 'practical', null, null),
  ('2027-09-27'::date, '08:00'::time, '16:00'::time, 'WM01WE03: Establish and maintain productive relationships with governmental and non-governmental service providers', 'practical', null, null),
  ('2027-09-28'::date, '08:00'::time, '16:00'::time, 'WM01WE03: Establish and maintain productive relationships with governmental and non-governmental service providers (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-09-29'::date, '08:00'::time, '16:00'::time, 'WM03WE01: Prepare at least 2 community profiles', 'practical', null, null),
  ('2027-09-30'::date, '08:00'::time, '16:00'::time, 'WM03WE01: Prepare at least 2 community profiles', 'practical', null, null),
  ('2027-10-04'::date, '08:00'::time, '16:00'::time, 'WM03WE01: Prepare at least 2 community profiles (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-10-05'::date, '08:00'::time, '16:00'::time, 'WM03WE01: Prepare at least 2 community profiles', 'practical', null, null),
  ('2027-10-06'::date, '08:00'::time, '16:00'::time, 'WM03WE01: Prepare at least 2 community profiles', 'practical', null, null),
  ('2027-10-07'::date, '08:00'::time, '16:00'::time, 'WM03WE01: Prepare at least 2 community profiles (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-10-11'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions', 'practical', null, null),
  ('2027-10-12'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions', 'practical', null, null),
  ('2027-10-13'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions', 'practical', null, null),
  ('2027-10-14'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-10-18'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions', 'practical', null, null),
  ('2027-10-19'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions', 'practical', null, null),
  ('2027-10-20'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions', 'practical', null, null),
  ('2027-10-21'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-10-25'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions', 'practical', null, null),
  ('2027-10-26'::date, '08:00'::time, '16:00'::time, 'WE03WM02: Plan and implement at least 2 community interventions (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-10-27'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-10-28'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-11-01'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-11-02'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-11-03'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-11-08'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-11-09'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-11-10'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-11-11'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-11-15'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-11-16'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection', 'practical', null, null),
  ('2027-11-17'::date, '08:00'::time, '16:00'::time, 'WM04WE01: Research and data collection (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory'),
  ('2027-11-18'::date, '08:00'::time, '16:00'::time, 'WM04WE02: Maintain filing systems', 'practical', null, null),
  ('2027-11-22'::date, '08:00'::time, '16:00'::time, 'WM04WE02: Maintain filing systems', 'practical', null, null),
  ('2027-11-23'::date, '08:00'::time, '16:00'::time, 'WM04WE02: Maintain filing systems', 'practical', null, null),
  ('2027-11-24'::date, '08:00'::time, '16:00'::time, 'WM04WE02: Maintain filing systems (incl. group supervision & POE)', 'practical', null, 'Group supervision & debriefing, POE assessment, revision of forms and theory')
  ) as v(d, s, e, t, k, v, n);

  -- Class dates follow the timetable (only filled in if empty).
  update public.learner_groups set start_date = coalesce(start_date, '2026-08-18'), end_date = coalesce(end_date, '2027-11-24')
   where id = _group;

  raise notice 'Added 151 timetable days.';
end $$;
