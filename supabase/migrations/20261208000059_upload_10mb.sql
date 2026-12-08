-- =====================================================================
-- CNS-IMS · Migration 059 – documents up to 10 MB
-- Application documents (online form and application page) and proofs of
-- payment may now be up to 10 MB each (was 5 MB).
-- Run after 058. Safe to run more than once.
-- =====================================================================

update storage.buckets set file_size_limit = 10485760 where id in ('application-files', 'payment-proofs');
