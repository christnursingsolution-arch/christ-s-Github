-- 097: the staff member who witnesses a signed form signs as well.
alter table public.signed_forms add column if not exists witness_signature text
  check (witness_signature is null or (witness_signature like 'data:image/png;base64,%' and length(witness_signature) < 600000));
