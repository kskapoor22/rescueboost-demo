// RescueBoost runtime configuration.
// Demo account still uses localStorage. Real register/login uses Supabase
// Auth + REST; any database failure falls back to demo data (see app.js).
// Requires migration-live-to-rescueboost.sql run once in SQL Editor.
//
// SUPABASE MODE (production): create a FREE Supabase project, run schema.sql
// in its SQL editor, then paste the project URL and the *anon/public* key
// below. The anon key is designed to be public in a browser app — Row Level
// Security in schema.sql is what protects the data.
// NEVER paste a service_role key, database password, or any payment secret
// here. Payment secrets belong only in server-side provider configuration.
window.RESCUEBOOST_CONFIG = {
  supabaseUrl: "https://vkmnbpmdqejxigodngir.supabase.co",
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZrbW5icG1kcWVqeGlnb2RuZ2lyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxNTQ2OTMsImV4cCI6MjExMzczMDY5M30.GOL_spTE5HUftRxJ8-syjqr8slAWMv9mQ-cvJjCTz5U", // anon/public only
  currency: "RM",
  appName: "RescueBoost"
};
