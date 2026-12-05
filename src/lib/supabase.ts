import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** True once the Supabase Project URL and anon key are set in .env */
export const isSupabaseConfigured = Boolean(url && anonKey);

// When not configured, the app shows a setup screen instead of using this client.
export const supabase: SupabaseClient = createClient(
  url || "http://localhost:54321",
  anonKey || "not-configured",
  { auth: { persistSession: true, autoRefreshToken: true } },
);

export const STUDENT_FILES_BUCKET = "student-files";
