// RescueBoost runtime configuration.
// LOCAL DEMO MODE (default): leave both Supabase values empty. The app then
// uses demo authentication + localStorage persistence in this browser.
//
// SUPABASE MODE (production): create a FREE Supabase project, run schema.sql
// in its SQL editor, then paste the project URL and the *anon/public* key
// below. The anon key is designed to be public in a browser app — Row Level
// Security in schema.sql is what protects the data.
// NEVER paste a service_role key, database password, or any payment secret
// here. Payment secrets belong only in server-side provider configuration.
window.RESCUEBOOST_CONFIG = {
  supabaseUrl: "",      // e.g. "https://YOUR-PROJECT-REF.supabase.co"
  supabaseAnonKey: "",  // anon/public key only — never service_role
  currency: "RM",
  appName: "RescueBoost"
};
