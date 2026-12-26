"use strict";
/* RescueBoost submission app (frontend).
 *
 * Screens (hash routes):
 *   #/login            demo login / register (Supabase Auth in production)
 *   #/dashboard        shelter overview + highest-risk pets
 *   #/pets             search / filter / sort / paginate pets
 *   #/pets/new         add-pet screen (separate screen)
 *   #/pets/:id         pet campaign detail (share, sponsor, inquiry)
 *   #/pets/:id/edit    edit pet, save changes
 *   #/pets/:id/sponsor payment screen (simulated provider checkout)
 *   #/donations        donation history
 *
 * Persistence NOW: localStorage in this browser — edits, new pets and
 * donations survive logout/login and page reloads on the same browser.
 * Persistence in PRODUCTION: Supabase free Postgres + Auth + Storage
 * (see schema.sql and config.js). The store layer below (loadState /
 * saveState) is the single seam to swap for Supabase REST/Auth calls;
 * screens never touch localStorage directly.
 *
 * Payments: NO card fields anywhere. Donors would pay on the provider's
 * hosted checkout (Stripe / PayPal / local e-wallet); here that step is
 * simulated and clearly labelled. No secrets in this file.
 */

const CFG = (typeof window !== "undefined" && window.RESCUEBOOST_CONFIG) || {};
const SUPABASE_CONFIGURED = Boolean(CFG.supabaseUrl && CFG.supabaseAnonKey);
const CURRENCY = CFG.currency || "RM";
const LS = {
  users: "rescueboost.users.v1",
  session: "rescueboost.session.v1",
  pets: "rescueboost.pets.v1",
  donations: "rescueboost.donations.v1",
  inquiries: "rescueboost.inquiries.v1",
  sb: "rescueboost.supabase.session.v1"
};
const DEMO_USER = { name: "Demo Shelter Staff", email: "shelter@rescueboost.demo", password: "demo1234" };

/* ---------------- risk model (real coefficients, see ../MODEL.md) ------- */
const MODEL = {
  intercept: 0.28583993813616965,
  coefficients: {
    is_dog: 0.26031146249490944, log1p_age_months: 0.17918979236630703,
    photos_capped_10: 0.008589283660779105, health_minor: 0.18028760474727007,
    health_serious: 0.9181916170298285, log1p_story_len: -0.05950213717040926,
    vaccinated_no: -0.15011210416382986, vaccinated_unsure: -0.1527228686982844,
    dewormed_no: 0.12266958290897928, dewormed_unsure: 0.05927939317480734,
    sterilised_no: -0.6059922448104453, sterilised_unsure: -0.18507142521656972
  }
};
function features(p) {
  return {
    is_dog: p.type === "dog" ? 1 : 0,
    log1p_age_months: Math.log1p(Math.min(Math.max(+p.age || 0, 0), 255)),
    photos_capped_10: Math.min(Math.max(+p.photos || 0, 0), 10),
    health_minor: p.health === "minor" ? 1 : 0,
    health_serious: p.health === "serious" ? 1 : 0,
    log1p_story_len: Math.log1p(Math.min(String(p.story || "").length, 5000)),
    vaccinated_no: p.vaccinated === "no" ? 1 : 0,
    vaccinated_unsure: p.vaccinated === "unsure" ? 1 : 0,
    dewormed_no: p.dewormed === "no" ? 1 : 0,
    dewormed_unsure: p.dewormed === "unsure" ? 1 : 0,
    sterilised_no: p.sterilised === "no" ? 1 : 0,
    sterilised_unsure: p.sterilised === "unsure" ? 1 : 0
  };
}
function slowRisk(p) {
  const f = features(p); let z = MODEL.intercept;
  for (const k in MODEL.coefficients) z += MODEL.coefficients[k] * f[k];
  return 1 / (1 + Math.exp(-z));
}
function riskPct(p) { return Math.round(slowRisk(p) * 100); }
function riskBand(p) { const r = riskPct(p); return r >= 60 ? "high" : r >= 45 ? "med" : "low"; }
function fixesFor(p) {
  const out = [];
  if ((+p.photos || 0) < 4) out.push("Add more clear photos (aim for 4–8, first photo = face, good light).");
  if (String(p.story || "").trim().length < 120) out.push("Write a fuller story: personality, habits, who this pet suits.");
  if (p.vaccinated !== "yes") out.push("Confirm vaccination status and upload the immunisation record.");
  if (p.dewormed !== "yes") out.push("Confirm deworming status with the vet record.");
  if (p.sterilised !== "yes") out.push("Book sterilisation on veterinary advice and note the date.");
  if (p.health !== "healthy") out.push("Explain the health condition plainly and what care/cost it needs.");
  if (!out.length) out.push("Listing looks complete — share the campaign and keep photos fresh.");
  return out;
}

/* ---------------- seed data (12 fictional demo pets) -------------------- */
function seedPets() {
  const rows = [
    ["Milo","Happy Paws Shelter","dog",18,2,"healthy","no","no","no",180,"available",65,"Friendly, shy at first, loves walks."],
    ["Luna","Happy Paws Shelter","cat",8,6,"healthy","yes","yes","yes",120,"available",40,"Gentle lap cat. Litter trained, good with children and other cats, loves sunny windows and quiet evenings at home."],
    ["Rocky","Second Chance Rescue","dog",60,3,"minor","yes","yes","yes",220,"available",90,"Senior boy with a grey muzzle and a huge heart. Slow walks, long naps, loyal to the end."],
    ["Mochi","Second Chance Rescue","cat",3,8,"healthy","yes","yes","no",100,"sponsored",100,"Playful kitten, first to greet visitors. Eating well, litter trained, ready for a family with time to play every day."],
    ["Bella","Happy Paws Shelter","dog",36,4,"serious","yes","yes","yes",350,"available",140,"Recovering from leg surgery. Needs follow-up vet visits and a calm home. Sweet, patient, house trained."],
    ["Kiki","Kampung Cat Haven","cat",24,1,"healthy","unsure","unsure","unsure",110,"available",0,"Quiet independent cat."],
    ["Max","Second Chance Rescue","dog",12,7,"healthy","yes","yes","yes",190,"available",55,"Energetic young dog, leash trained, loves fetch and car rides. Best with an active family and a fenced yard to run in."],
    ["Snowy","Kampung Cat Haven","cat",48,5,"minor","yes","yes","yes",140,"available",30,"Calm older cat with a soft white coat. Enjoys gentle brushing and sleeping near her people."],
    ["Coco","Happy Paws Shelter","dog",6,9,"healthy","yes","yes","no",160,"adopted",160,"Cheerful puppy who found her forever home. Thank you to everyone who sponsored and shared her campaign!"],
    ["Tiger","Kampung Cat Haven","cat",30,2,"healthy","no","no","no",115,"available",10,"Handsome tabby, a little shy with strangers but affectionate once he trusts you."],
    ["Daisy","Second Chance Rescue","dog",84,4,"minor","yes","yes","yes",240,"available",75,"Gentle senior lady. Arthritis managed with medication. She asks only for a soft bed and kind hands."],
    ["Pip","Happy Paws Shelter","cat",2,5,"healthy","no","yes","no",95,"sponsored",95,"Tiny kitten rescued from a drain. Bottle-fed, now eating on his own and full of mischief."]
  ];
  return rows.map((r, i) => ({
    id: String(i + 1), name: r[0], shelter: r[1], type: r[2], age: r[3],
    photos: r[4], health: r[5], vaccinated: r[6], dewormed: r[7],
    sterilised: r[8], cost: r[9], status: r[10], raised: r[11], story: r[12],
    photoItems: [], docItems: [],
    createdAt: "2026-12-24T00:00:00.000Z", updatedAt: "2026-12-24T00:00:00.000Z"
  }));
}

/* ---------------- store layer (swap seam for Supabase) ------------------ */
function lsGet(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
  catch (e) { return fallback; }
}
function lsSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (e) { toast("Storage is full in this browser — remove large photos/documents and try again."); return false; }
}
let state = { user: null, pets: [], donations: [], inquiries: [], backend: "local", shelterId: null, sb: null };
function loadState() {
  state.pets = lsGet(LS.pets, null) || seedPets();
  state.donations = lsGet(LS.donations, []);
  state.inquiries = lsGet(LS.inquiries, []);
  const session = lsGet(LS.session, null);
  state.user = session && session.email ? session : null;
  savePets();
}
function savePets() { return lsSet(LS.pets, state.pets); }
function saveDonations() { return lsSet(LS.donations, state.donations); }
function saveInquiries() { return lsSet(LS.inquiries, state.inquiries); }
function findPet(id) { return state.pets.find(p => String(p.id) === String(id)) || null; }
function uid(prefix) {
  return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

/* ---------------- demo auth (Supabase Auth in production) --------------- */
async function hashPassword(pw) {
  // Demo-only local hashing so plaintext passwords are not kept in
  // localStorage. Production must use Supabase Auth — never roll your own.
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("rb-demo:" + pw));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
  } catch (e) {
    let h = 5381; const s = "rb-demo:" + pw;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return "fallback-" + h.toString(16);
  }
}
async function demoLogin(email, password) {
  email = String(email || "").trim().toLowerCase();
  if (email === DEMO_USER.email && password === DEMO_USER.password) {
    return { name: DEMO_USER.name, email };
  }
  const users = lsGet(LS.users, []);
  const u = users.find(x => x.email === email);
  if (!u) throw new Error("No account for that email in this browser yet — use Register, or the demo account below.");
  if (u.passwordHash !== await hashPassword(password)) throw new Error("Wrong password for that email.");
  return { name: u.name, email: u.email };
}
async function demoRegister(name, email, password) {
  name = String(name || "").trim();
  email = String(email || "").trim().toLowerCase();
  if (name.length < 2) throw new Error("Please enter your name or shelter name.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Please enter a valid email address.");
  if (String(password || "").length < 6) throw new Error("Password must be at least 6 characters.");
  if (email === DEMO_USER.email) throw new Error("That is the shared demo account — just log in with it.");
  const users = lsGet(LS.users, []);
  if (users.some(x => x.email === email)) throw new Error("Account already exists — log in instead.");
  users.push({ name, email, passwordHash: await hashPassword(password), createdAt: new Date().toISOString() });
  lsSet(LS.users, users);
  return { name, email };
}
function setSession(user) { state.user = user; lsSet(LS.session, user); }
function clearSession() { state.user = null; state.sb = null; state.backend = "local"; state.shelterId = null; try { localStorage.removeItem(LS.session); localStorage.removeItem(LS.sb); } catch (e) {} }

/* ---------------- Supabase Auth/REST adapter (free tier) -----------------
 * Active only when config.js has URL + anon key AND a real (non-demo)
 * account signs in. Any failure falls back to local demo data so the
 * public demo never breaks. Browser can insert donations as 'pending'
 * only (RLS); a server webhook marks them paid. No card data here. */
function sbBase() { return String(CFG.supabaseUrl || "").replace(/\/$/, ""); }
async function sbFetch(path, opts) {
  opts = opts || {};
  const headers = Object.assign({ apikey: CFG.supabaseAnonKey,
    "Content-Type": "application/json" }, opts.headers || {});
  headers.Authorization = "Bearer " + (state.sb && state.sb.access_token
    ? state.sb.access_token : CFG.supabaseAnonKey);
  const res = await fetch(sbBase() + path,
    { method: opts.method || "GET", headers, body: opts.body });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) {}
  if (!res.ok) throw new Error((data && (data.message || data.msg || data.error_description)) ||
    ("Supabase request failed (" + res.status + ")"));
  return data;
}
function ageMonthsFromLabel(v) {
  const t = String(v || "").toLowerCase();
  if (t.includes("baby") || t.includes("kitten") || t.includes("puppy")) return 3;
  if (t.includes("young")) return 12;
  if (t.includes("senior")) return 96;
  return 36;
}
function mapPetRow(r) {
  const type = String(r.type || "dog").toLowerCase().includes("cat") ? "cat" : "dog";
  const status = r.status === "adoptable" ? "available"
    : ["available","sponsored","adopted","fostered"].includes(r.status) ? r.status : "available";
  return { id: r.id, shelterId: r.shelter_id,
    shelter: (r.shelters && r.shelters.name) || r.shelter_name || "Shelter",
    name: r.name || "Unnamed", type, status,
    age: r.age_months != null && +r.age_months > 0 ? +r.age_months : ageMonthsFromLabel(r.age),
    photos: Math.max(+r.photo_count || 0,
      Array.isArray(r.photos) ? r.photos.length : 0, r.primary_photo_url ? 1 : 0),
    health: ["healthy","minor","serious"].includes(r.health) ? r.health : "healthy",
    vaccinated: r.vaccinated || "unsure", dewormed: r.dewormed || "unsure",
    sterilised: r.sterilised || "unsure",
    cost: +r.monthly_cost || 150, raised: +r.raised_cached || 0,
    story: r.story || r.description || "",
    photoItems: r.primary_photo_url ? [{ name: "photo", dataUrl: r.primary_photo_url }] : [],
    docItems: [], createdAt: r.created_at, updatedAt: r.updated_at };
}
function petToRow(p) {
  return { shelter_id: p.shelterId || state.shelterId, name: p.name, type: p.type,
    status: p.status, age_months: +p.age || 0, photo_count: +p.photos || 0,
    health: p.health, vaccinated: p.vaccinated, dewormed: p.dewormed,
    sterilised: p.sterilised, story: p.story, description: p.story,
    monthly_cost: +p.cost || 0,
    created_by: state.sb && state.sb.user ? state.sb.user.id : null };
}
async function ensureShelter() {
  const uidSb = state.sb.user.id;
  const mine = await sbFetch("/rest/v1/shelter_members?select=shelter_id,shelters(name)&user_id=eq." + uidSb);
  if (mine && mine.length) { state.shelterId = mine[0].shelter_id; return mine[0]; }
  const created = await sbFetch("/rest/v1/shelters", { method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ name: state.user.name, contact_email: state.user.email, created_by: uidSb }) });
  const shelter = created[0];
  await sbFetch("/rest/v1/shelter_members", { method: "POST",
    body: JSON.stringify({ shelter_id: shelter.id, user_id: uidSb, role: "owner" }) });
  state.shelterId = shelter.id;
  return { shelter_id: shelter.id, shelters: { name: shelter.name } };
}
async function loadRemote() {
  await ensureShelter();
  let rows;
  try { rows = await sbFetch("/rest/v1/pets?select=*,shelters(name)&order=created_at.desc&limit=500"); }
  catch (e) { rows = await sbFetch("/rest/v1/pets?select=*&order=created_at.desc&limit=500"); }
  state.pets = (rows || []).map(mapPetRow);
  try {
    const dons = await sbFetch("/rest/v1/donations?select=*&order=created_at.desc&limit=200");
    state.donations = (dons || []).map(d => ({ id: d.id, petId: d.pet_id,
      petName: (findPet(d.pet_id) || {}).name || "Pet", shelter: state.user.name,
      amount: +d.amount, donor: d.donor_name, email: d.donor_email,
      method: d.provider, status: d.status, createdAt: d.created_at }));
  } catch (e) { /* donations table may await migration */ }
  try {
    const inqs = await sbFetch("/rest/v1/adoption_inquiries?select=*&order=created_at.desc&limit=200");
    state.inquiries = (inqs || []).map(i => ({ id: i.id, petId: i.pet_id,
      petName: (findPet(i.pet_id) || {}).name || "Pet", name: i.name,
      contact: i.contact, message: i.message, createdAt: i.created_at }));
  } catch (e) { /* inquiries table may await migration */ }
  state.backend = "supabase";
  savePets(); saveDonations(); saveInquiries();
}
async function sbAuth(path, payload) {
  const data = await sbFetch(path, { method: "POST", body: JSON.stringify(payload) });
  if (!data || !data.access_token) {
    throw new Error("Account created — please confirm your email, then log in.");
  }
  state.sb = data; lsSet(LS.sb, data);
  const u = data.user || {};
  const name = (u.user_metadata && u.user_metadata.display_name) || payload.display_name || u.email;
  return { name, email: u.email };
}
async function sbLogin(email, password) {
  return sbAuth("/auth/v1/token?grant_type=password", { email, password });
}
async function sbRegister(name, email, password) {
  if (String(password || "").length < 6) throw new Error("Password must be at least 6 characters.");
  return sbAuth("/auth/v1/signup",
    { email, password, data: { display_name: name }, display_name: name });
}
async function restoreSbSession() {
  if (!SUPABASE_CONFIGURED) return;
  const saved = lsGet(LS.sb, null);
  if (!saved || !saved.access_token) return;
  state.sb = saved;
  try {
    const u = await sbFetch("/auth/v1/user");
    state.user = { name: (u.user_metadata && u.user_metadata.display_name) || u.email, email: u.email };
    state.sb.user = u;
    await loadRemote();
  } catch (e) {
    state.sb = null; state.backend = "local";
    try { localStorage.removeItem(LS.sb); } catch (err) {}
  }
}
async function persistPetRemote(pet, isNew) {
  if (state.backend !== "supabase") return pet;
  if (!pet.shelterId) pet.shelterId = state.shelterId;
  if (isNew) {
    const rows = await sbFetch("/rest/v1/pets", { method: "POST",
      headers: { Prefer: "return=representation" }, body: JSON.stringify(petToRow(pet)) });
    return mapPetRow(rows[0]);
  }
  const rows = await sbFetch("/rest/v1/pets?id=eq." + encodeURIComponent(pet.id),
    { method: "PATCH", headers: { Prefer: "return=representation" },
      body: JSON.stringify(petToRow(pet)) });
  if (!rows || !rows.length) throw new Error("Save was blocked — you can only edit your own shelter's pets.");
  return mapPetRow(rows[0]);
}


/* ---------------- small helpers ----------------------------------------- */
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function money(n) { return CURRENCY + Number(n || 0).toLocaleString("en-MY", { maximumFractionDigits: 2 }); }
function progress(p) { return p.cost > 0 ? Math.min(100, Math.round(p.raised / p.cost * 100)) : 0; }
function fmtSize(n) { return n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB"; }
function ageLabel(m) { m = +m || 0; return m < 12 ? m + " mo" : (Math.floor(m / 12)) + " yr" + (m % 12 ? " " + (m % 12) + " mo" : ""); }
let toastTimer = null;
function toast(msg) {
  const el = document.getElementById("toast"); if (!el) return;
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3600);
}
function petUrl(p) { return location.href.split("#")[0] + "#/pets/" + encodeURIComponent(p.id); }
function shareText(p) {
  return "Meet " + p.name + " at " + p.shelter + " — " + riskPct(p) +
    "% slow-adoption risk. Sponsor " + p.name + "'s care (" + money(p.cost) +
    "/month) or share to help find a family: " + petUrl(p);
}
function riskBadge(p) {
  return '<span class="badge b-' + riskBand(p) + '">' + riskPct(p) + "% slow-adoption risk</span>";
}
function coverHtml(p) {
  if (p.photoItems && p.photoItems.length && p.photoItems[0].dataUrl) {
    return '<div class="pet-cover"><img src="' + p.photoItems[0].dataUrl + '" alt="Photo of ' + esc(p.name) + '"></div>';
  }
  return '<div class="pet-cover" aria-hidden="true">' + (p.type === "dog" ? "🐶" : "🐱") + "</div>";
}
function petCard(p) {
  return '<article class="pet-card">' + coverHtml(p) +
    '<div class="pet-body"><h3>' + esc(p.name) + " " + riskBadge(p) + "</h3>" +
    '<div><span class="badge b-status">' + esc(p.status) + '</span> ' +
    '<span class="badge b-status">' + (p.type === "dog" ? "Dog" : "Cat") + " · " + ageLabel(p.age) + "</span></div>" +
    '<p class="pet-story">' + esc(p.story) + "</p>" +
    '<p class="pet-meta">' + esc(p.shelter) + " · " + money(p.cost) + "/month care</p>" +
    '<div class="bar" role="progressbar" aria-valuenow="' + progress(p) + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + progress(p) + '%"></i></div>' +
    '<p class="pet-meta">' + money(p.raised) + " of " + money(p.cost) + " sponsored (" + progress(p) + "%)</p>" +
    '<div class="pet-foot"><a class="btn btn-small" href="#/pets/' + encodeURIComponent(p.id) + '">View campaign</a>' +
    '<a class="btn btn-ghost btn-small" href="#/pets/' + encodeURIComponent(p.id) + '/edit">Edit</a>' +
    '<a class="btn btn-ghost btn-small" href="#/pets/' + encodeURIComponent(p.id) + '/sponsor">Sponsor</a></div>' +
    "</div></article>";
}
function options(list, current) {
  return list.map(([v, label]) =>
    '<option value="' + esc(v) + '"' + (String(current) === String(v) ? " selected" : "") + ">" + esc(label) + "</option>").join("");
}
const TYPE_OPTS = [["dog", "Dog"], ["cat", "Cat"]];
const HEALTH_OPTS = [["healthy", "Healthy"], ["minor", "Minor injury / illness"], ["serious", "Serious injury / illness"]];
const YESNO_OPTS = [["yes", "Yes"], ["no", "No"], ["unsure", "Not sure"]];
const STATUS_OPTS = [["available", "Available"], ["sponsored", "Sponsored"], ["adopted", "Adopted"], ["fostered", "Fostered"]];

/* ---------------- router ------------------------------------------------- */
const main = () => document.getElementById("main");
function navigate(hash) { if (location.hash === hash) render(); else location.hash = hash; }
function parseRoute() {
  const raw = (location.hash || "#/dashboard").replace(/^#/, "");
  const [path, query] = raw.split("?");
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  return { parts, params: new URLSearchParams(query || "") };
}
function render() {
  const { parts, params } = parseRoute();
  const topbar = document.getElementById("topbar");
  const isLogin = parts[0] === "login" || parts.length === 0 && !state.user;
  if (!state.user && parts[0] !== "login") { location.hash = "#/login"; return; }
  if (state.user && (parts[0] === "login" || parts.length === 0)) { location.hash = "#/dashboard"; return; }
  topbar.hidden = !state.user;
  if (state.user) {
    document.getElementById("userLabel").textContent = state.user.name + " · " + state.user.email;
    const badge = document.getElementById("modeBadge");
    badge.textContent = state.backend === "supabase" ? "Supabase live" : "Demo data · this browser";
    badge.classList.toggle("live", state.backend === "supabase");
    const navKey = parts[0] === "pets" && parts[1] === "new" ? "new"
      : parts[0] === "pets" ? "pets" : parts[0];
    document.querySelectorAll("[data-nav]").forEach(a =>
      a.classList.toggle("active", a.getAttribute("data-nav") === navKey));
  }
  document.getElementById("footerMode").textContent = state.backend === "supabase"
    ? "Live mode: Supabase Auth + database (Row Level Security). Donations are recorded pending until a payment provider webhook confirms them."
    : "Demo mode: accounts, pets, edits and donations are saved in this browser (localStorage) and survive logout/login here. Register a real shelter account to use the Supabase database.";
  if (isLogin || parts[0] === "login") return viewLogin(params);
  if (parts[0] === "dashboard") return viewDashboard();
  if (parts[0] === "donations") return viewDonations();
  if (parts[0] === "pets" && parts.length === 1) return viewSearch(params);
  if (parts[0] === "pets" && parts[1] === "new") return viewPetForm(null);
  if (parts[0] === "pets" && parts[2] === "edit") return viewPetForm(findPet(parts[1]));
  if (parts[0] === "pets" && parts[2] === "sponsor") return viewSponsor(findPet(parts[1]));
  if (parts[0] === "pets" && parts[1]) return viewDetail(findPet(parts[1]));
  main().innerHTML = '<div class="card empty"><h1>Page not found</h1><p><a href="#/dashboard">Back to dashboard</a></p></div>';
}
if (typeof window !== "undefined") window.addEventListener("hashchange", render);

/* ---------------- login screen ------------------------------------------ */
function viewLogin(params) {
  const tab = params.get("tab") === "register" ? "register" : "login";
  main().innerHTML =
  '<div class="login-wrap"><div class="login-card">' +
    '<div class="login-head"><div class="brand-mark" aria-hidden="true">🐾</div>' +
    "<h1>RescueBoost</h1><p>Shelter fundraising for every pet — find the ones " +
    "most at risk of being overlooked, and boost their campaigns.</p></div>" +
    '<div class="login-body">' +
    '<div class="tabs" role="tablist">' +
      '<button type="button" data-tab="login" class="' + (tab === "login" ? "active" : "") + '">Log in</button>' +
      '<button type="button" data-tab="register" class="' + (tab === "register" ? "active" : "") + '">Register shelter</button></div>' +
    '<div id="authError" class="error" hidden></div>' +
    '<form id="authForm" novalidate>' +
      (tab === "register"
        ? '<div class="field"><label for="authName">Your name / shelter name</label>' +
          '<input id="authName" autocomplete="name" placeholder="e.g. Happy Paws Shelter" required></div>' : "") +
      '<div class="field"><label for="authEmail">Email</label>' +
      '<input id="authEmail" type="email" autocomplete="email" placeholder="you@shelter.org" required></div>' +
      '<div class="field"><label for="authPassword">Password</label>' +
      '<input id="authPassword" type="password" autocomplete="' +
        (tab === "register" ? "new-password" : "current-password") + '" required></div>' +
      '<button class="btn btn-block" type="submit">' +
        (tab === "register" ? "Create account" : "Log in") + "</button></form>" +
    '<div class="demo-box"><b>Demo account</b> (works immediately):<br>' +
      "Email <code>" + DEMO_USER.email + "</code><br>Password <code>" + DEMO_USER.password + "</code><br>" +
      '<button id="demoFill" class="btn btn-ghost btn-small" type="button" style="margin-top:9px">Fill demo login</button>' +
      '<p class="hint" style="margin:10px 0 0">Demo accounts and all changes are saved in this browser only. ' +
      "Production login is Supabase Auth with Row Level Security (schema.sql).</p></div>" +
    "</div></div></div>";
  document.querySelectorAll("[data-tab]").forEach(b =>
    b.addEventListener("click", () => navigate("#/login?tab=" + b.getAttribute("data-tab"))));
  document.getElementById("demoFill").addEventListener("click", () => {
    if (tab !== "login") { navigate("#/login"); return; }
    document.getElementById("authEmail").value = DEMO_USER.email;
    document.getElementById("authPassword").value = DEMO_USER.password;
  });
  document.getElementById("authForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const err = document.getElementById("authError"); err.hidden = true;
    const email = document.getElementById("authEmail").value;
    const password = document.getElementById("authPassword").value;
    try {
      const isDemo = String(email).trim().toLowerCase() === DEMO_USER.email;
      let user;
      if (SUPABASE_CONFIGURED && !isDemo) {
        user = tab === "register"
          ? await sbRegister(document.getElementById("authName").value.trim(), email.trim(), password)
          : await sbLogin(email.trim(), password);
        setSession(user);
        try { await loadRemote(); }
        catch (e2) { state.backend = "local";
          toast("Signed in, but database not ready (" + e2.message + ") — showing demo data."); }
      } else {
        user = tab === "register"
          ? await demoRegister(document.getElementById("authName").value, email, password)
          : await demoLogin(email, password);
        setSession(user);
      }
      toast("Welcome, " + user.name + " 👋");
      navigate("#/dashboard");
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  });
}

/* ---------------- dashboard ---------------------------------------------- */
function viewDashboard() {
  const pets = state.pets;
  const available = pets.filter(p => p.status === "available");
  const high = pets.filter(p => riskBand(p) === "high" && p.status === "available");
  const raised = pets.reduce((s, p) => s + (+p.raised || 0), 0);
  const need = pets.reduce((s, p) => s + (+p.cost || 0), 0);
  const top = [...available].sort((a, b) => riskPct(b) - riskPct(a)).slice(0, 3);
  main().innerHTML =
    '<section class="hero"><h1>Every pet deserves to be seen.</h1>' +
    "<p>RescueBoost scores each pet's slow-adoption risk from real historical data, " +
    "shows exactly how to improve the listing, and turns care costs into sponsor " +
    "campaigns families can share.</p>" +
    '<div class="actions"><a class="btn" href="#/pets" style="background:#fff;color:#6d28d9">Search pets</a>' +
    '<a class="btn btn-ghost" href="#/pets/new">＋ Add a pet</a></div></section>' +
    '<section class="stats" aria-label="Shelter summary">' +
      stat(pets.length, "Pets in system") + stat(available.length, "Available now") +
      stat(high.length, "High risk & available") +
      stat(money(raised) + " / " + money(need), "Sponsored this month") +
    "</section>" +
    '<section class="card"><div class="page-head"><div><h1 style="font-size:22px">Needs a boost first</h1>' +
    '<p>Highest slow-adoption risk among available pets.</p></div>' +
    '<a class="btn btn-ghost btn-small" href="#/pets?risk=high&status=available">See all high-risk</a></div>' +
    (top.length ? '<div class="pet-grid">' + top.map(petCard).join("") + "</div>"
                : '<p class="empty">No available pets yet — add your first pet.</p>') +
    "</section>" +
    '<section class="card"><h2 style="margin-top:0">Demo data</h2>' +
    '<p class="hint">Changes you make are saved in this browser and are still here after you log out and back in. ' +
    "Resetting restores the 12 sample pets and clears demo donations/inquiries.</p>" +
    '<button id="resetDemo" class="btn btn-danger btn-small" type="button">Reset demo data</button></section>';
  function stat(num, lbl) {
    return '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + "</div></div>";
  }
  document.getElementById("resetDemo").addEventListener("click", () => {
    if (!confirm("Reset to the 12 sample pets? Your edits, added pets and demo donations in this browser will be cleared.")) return;
    state.pets = seedPets(); state.donations = []; state.inquiries = [];
    savePets(); saveDonations(); saveInquiries();
    toast("Demo data reset."); render();
  });
}

/* ---------------- search pets screen ------------------------------------- */
const PAGE_SIZE = 9;
function filteredPets(params) {
  const q = (params.get("q") || "").trim().toLowerCase();
  const type = params.get("type") || "", risk = params.get("risk") || "";
  const status = params.get("status") || "", shelter = params.get("shelter") || "";
  const sort = params.get("sort") || "risk";
  const list = state.pets.filter(p =>
    (!q || (p.name + " " + p.story + " " + p.shelter).toLowerCase().includes(q)) &&
    (!type || p.type === type) && (!risk || riskBand(p) === risk) &&
    (!status || p.status === status) && (!shelter || p.shelter === shelter));
  const by = {
    risk: (a, b) => riskPct(b) - riskPct(a), cost: (a, b) => b.cost - a.cost,
    name: (a, b) => a.name.localeCompare(b.name), age: (a, b) => b.age - a.age,
    newest: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt))
  };
  return list.sort(by[sort] || by.risk);
}
function viewSearch(params) {
  const shelters = [...new Set(state.pets.map(p => p.shelter))].sort();
  const list = filteredPets(params);
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  let page = Math.min(Math.max(1, parseInt(params.get("page") || "1", 10) || 1), pages);
  const shown = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const sel = (name, label, opts) =>
    '<div><label for="f-' + name + '">' + label + '</label><select id="f-' + name + '" data-filter="' + name + '">' +
    options(opts, params.get(name) || "") + "</select></div>";
  main().innerHTML =
    '<div class="page-head"><div><h1>Search Pets</h1>' +
    "<p>Find a pet, open the campaign, edit the listing or sponsor care.</p></div>" +
    '<a class="btn" href="#/pets/new">＋ Add Pet</a></div>' +
    '<section class="card"><div class="filters">' +
      '<div><label for="f-q">Search name, story or shelter</label>' +
      '<input id="f-q" data-filter="q" type="search" placeholder="e.g. Milo, shy, Happy Paws" value="' + esc(params.get("q") || "") + '"></div>' +
      sel("type", "Type", [["", "All types"], ...TYPE_OPTS]) +
      sel("risk", "Risk", [["", "All risk"], ["high", "High (60%+)"], ["med", "Medium (45–59%)"], ["low", "Low (<45%)"]]) +
      sel("status", "Status", [["", "All statuses"], ...STATUS_OPTS]) +
      sel("shelter", "Shelter", [["", "All shelters"], ...shelters.map(s => [s, s])]) +
      sel("sort", "Sort by", [["risk", "Highest risk"], ["cost", "Highest care cost"], ["age", "Oldest first"], ["name", "Name A–Z"], ["newest", "Newest first"]]) +
    "</div>" +
    '<p class="hint" style="margin:14px 0 0">Showing ' + shown.length + " of " + list.length +
    " matching pets (" + state.pets.length + " total) — page " + page + " of " + pages + ".</p></section>" +
    (shown.length
      ? '<div class="pet-grid">' + shown.map(petCard).join("") + "</div>"
      : '<section class="card empty"><h2>No pets match</h2><p>Try clearing the search or filters.</p>' +
        '<a class="btn btn-ghost" href="#/pets">Clear filters</a></section>') +
    (pages > 1
      ? '<nav class="pager" aria-label="Pages">' +
        '<button class="btn btn-ghost btn-small" data-page="' + (page - 1) + '"' + (page <= 1 ? " disabled" : "") + ">← Previous</button>" +
        "<span>Page " + page + " of " + pages + "</span>" +
        '<button class="btn btn-ghost btn-small" data-page="' + (page + 1) + '"' + (page >= pages ? " disabled" : "") + ">Next →</button></nav>"
      : "");
  let debounce = null;
  document.querySelectorAll("[data-filter]").forEach(el => {
    el.addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const next = new URLSearchParams(params);
        document.querySelectorAll("[data-filter]").forEach(f => {
          const v = f.value.trim();
          if (v) next.set(f.getAttribute("data-filter"), v);
          else next.delete(f.getAttribute("data-filter"));
        });
        next.delete("page");
        const hash = "#/pets" + (next.toString() ? "?" + next.toString() : "");
        const wasSearch = el.id === "f-q";
        const caret = wasSearch ? el.selectionStart : null;
        if (location.hash !== hash) history.replaceState(null, "", hash);
        render();
        if (wasSearch) { // restore focus/caret lost by re-render
          const q = document.getElementById("f-q");
          if (q) { q.focus(); try { q.setSelectionRange(caret, caret); } catch (e) {} }
        }
      }, el.id === "f-q" ? 350 : 0);
    });
  });
  document.querySelectorAll("[data-page]").forEach(b =>
    b.addEventListener("click", () => {
      const next = new URLSearchParams(params);
      next.set("page", b.getAttribute("data-page"));
      navigate("#/pets?" + next.toString());
    }));
}

/* ---------------- add / edit pet screen ---------------------------------- */
function petFormHtml(p) {
  const isNew = !p;
  p = p || { name: "", shelter: state.user ? state.user.name : "", type: "dog", age: 12,
    photos: 0, health: "healthy", vaccinated: "unsure", dewormed: "unsure",
    sterilised: "unsure", cost: 150, status: "available", raised: 0, story: "",
    photoItems: [], docItems: [] };
  const field = (id, label, inner, hint) =>
    '<div><label for="' + id + '">' + label + "</label>" + inner +
    (hint ? '<p class="hint">' + hint + "</p>" : "") + "</div>";
  const input = (id, val, attrs) => '<input id="' + id + '" value="' + esc(val) + '" ' + (attrs || "") + ">";
  const select = (id, opts, val) => '<select id="' + id + '">' + options(opts, val) + "</select>";
  return '<div class="page-head"><div><h1>' + (isNew ? "Add a Pet" : "Edit " + esc(p.name)) + "</h1>" +
    "<p>" + (isNew ? "Create the listing and its sponsor campaign in one step."
                   : "Changes save to the database and stay saved for future logins.") + "</p></div>" +
    '<a class="btn btn-ghost" href="' + (isNew ? "#/pets" : "#/pets/" + encodeURIComponent(p.id)) + '">← Back</a></div>' +
    '<form id="petForm" class="card" novalidate><div id="formError" class="error" hidden></div>' +
    '<div class="form-grid">' +
      field("pf-name", "Pet name *", input("pf-name", p.name, 'required placeholder="e.g. Milo"')) +
      field("pf-shelter", "Shelter / rescuer *", input("pf-shelter", p.shelter, "required")) +
      field("pf-type", "Type", select("pf-type", TYPE_OPTS, p.type)) +
      field("pf-status", "Status", select("pf-status", STATUS_OPTS, p.status)) +
      field("pf-age", "Age (months)", input("pf-age", p.age, 'type="number" min="0" max="300" step="1"')) +
      field("pf-cost", "Monthly care cost (" + CURRENCY + ")", input("pf-cost", p.cost, 'type="number" min="0" step="1"'),
        "Food, litter, routine vet care — sponsor tiers are built from this.") +
      field("pf-health", "Health", select("pf-health", HEALTH_OPTS, p.health)) +
      field("pf-photos", "Photos ready (count)", input("pf-photos", p.photos, 'type="number" min="0" max="30" step="1"'),
        "Auto-updates when you upload photos below; you can also type a count.") +
      field("pf-vaccinated", "Vaccinated", select("pf-vaccinated", YESNO_OPTS, p.vaccinated)) +
      field("pf-dewormed", "Dewormed", select("pf-dewormed", YESNO_OPTS, p.dewormed)) +
      field("pf-sterilised", "Sterilised", select("pf-sterilised", YESNO_OPTS, p.sterilised)) +
      field("pf-raised", "Already sponsored this month (" + CURRENCY + ")",
        input("pf-raised", p.raised, 'type="number" min="0" step="1"')) +
      '<div class="full"><label for="pf-story">Story *</label>' +
        '<textarea id="pf-story" placeholder="Personality, habits, health notes, and the home this pet would love…">' +
        esc(p.story) + "</textarea>" +
        '<p class="hint">A fuller, honest story helps families choose — and is part of the risk score.</p></div>' +
      '<div class="full"><label for="pf-photoFiles">Pet photos</label>' +
        '<input id="pf-photoFiles" type="file" accept="image/*" multiple>' +
        '<div id="photoPreview" class="upload-preview"></div></div>' +
      '<div class="full"><label for="pf-docFiles">Immunisation / vet documents (PDF or image)</label>' +
        '<input id="pf-docFiles" type="file" accept="application/pdf,image/*" multiple>' +
        '<div id="docPreview" style="margin-top:10px"></div>' +
        '<p class="hint">Demo mode keeps files in this browser. Production stores them in Supabase Storage ' +
        "(photos public, documents private to shelter staff — see schema.sql).</p></div>" +
    "</div>" +
    '<div class="notice" id="liveRisk" style="margin-top:18px"></div>' +
    '<div class="actions"><button class="btn" type="submit">' +
      (isNew ? "Save pet & create campaign" : "Save changes") + "</button>" +
    '<a class="btn btn-ghost" href="' + (isNew ? "#/pets" : "#/pets/" + encodeURIComponent(p.id)) + '">Cancel</a>' +
    (isNew ? "" : '<button class="btn btn-danger" type="button" id="deletePet" style="margin-left:auto">Delete pet</button>') +
    "</div></form>";
}
function readFiles(fileList, maxBytes) {
  return Promise.all([...fileList].map(file => new Promise(resolve => {
    if (file.size > maxBytes) { resolve({ name: file.name, type: file.type, size: file.size, dataUrl: "", tooLarge: true }); return; }
    const r = new FileReader();
    r.onload = () => resolve({ name: file.name, type: file.type, size: file.size, dataUrl: String(r.result) });
    r.onerror = () => resolve({ name: file.name, type: file.type, size: file.size, dataUrl: "" });
    r.readAsDataURL(file);
  })));
}
function viewPetForm(existing) {
  if (arguments.length && existing === null && parseRoute().parts[2] === "edit") {
    main().innerHTML = '<div class="card empty"><h1>Pet not found</h1><p><a href="#/pets">Back to search</a></p></div>';
    return;
  }
  const isNew = !existing;
  let photoItems = existing ? [...(existing.photoItems || [])] : [];
  let docItems = existing ? [...(existing.docItems || [])] : [];
  main().innerHTML = petFormHtml(existing);
  const $ = id => document.getElementById(id);
  function collect() {
    return {
      name: $("pf-name").value.trim(), shelter: $("pf-shelter").value.trim(),
      type: $("pf-type").value, status: $("pf-status").value,
      age: Math.max(0, parseInt($("pf-age").value, 10) || 0),
      cost: Math.max(0, parseFloat($("pf-cost").value) || 0),
      health: $("pf-health").value,
      photos: Math.max(0, parseInt($("pf-photos").value, 10) || 0),
      vaccinated: $("pf-vaccinated").value, dewormed: $("pf-dewormed").value,
      sterilised: $("pf-sterilised").value,
      raised: Math.max(0, parseFloat($("pf-raised").value) || 0),
      story: $("pf-story").value.trim(), photoItems, docItems
    };
  }
  function paintUploads() {
    $("photoPreview").innerHTML = photoItems.map((it, i) =>
      "<figure>" + (it.dataUrl ? '<img src="' + it.dataUrl + '" alt="">' : '<div class="pet-cover" style="height:84px;font-size:34px">🖼️</div>') +
      "<figcaption>" + esc(it.name) + '<br><button type="button" class="btn btn-ghost btn-small" data-rm-photo="' + i + '">Remove</button></figcaption></figure>').join("");
    $("docPreview").innerHTML = docItems.length
      ? '<ul class="doc-list">' + docItems.map((it, i) =>
          "<li><span>📄 " + esc(it.name) + ' <span class="hint">(' + fmtSize(it.size || 0) + (it.tooLarge ? ", too large for demo storage — metadata only" : "") + ")</span></span>" +
          '<button type="button" class="btn btn-ghost btn-small" data-rm-doc="' + i + '">Remove</button></li>').join("") + "</ul>"
      : '<p class="hint">No documents yet.</p>';
    document.querySelectorAll("[data-rm-photo]").forEach(b => b.addEventListener("click", () => {
      photoItems.splice(+b.getAttribute("data-rm-photo"), 1); syncPhotoCount(); paintUploads(); paintRisk();
    }));
    document.querySelectorAll("[data-rm-doc]").forEach(b => b.addEventListener("click", () => {
      docItems.splice(+b.getAttribute("data-rm-doc"), 1); paintUploads();
    }));
  }
  function syncPhotoCount() { if (photoItems.length) $("pf-photos").value = photoItems.length; }
  function paintRisk() {
    const p = collect();
    $("liveRisk").innerHTML = "<b>Live slow-adoption risk: " + riskPct(p) + "%</b> (" + riskBand(p) +
      ") — updates as you type. Top fixes: " + esc(fixesFor(p).slice(0, 2).join(" "));
  }
  $("pf-photoFiles").addEventListener("change", async ev => {
    const items = await readFiles(ev.target.files, 1500000);
    photoItems = photoItems.concat(items); syncPhotoCount(); paintUploads(); paintRisk();
    if (items.some(i => i.tooLarge)) toast("A photo over 1.5 MB was kept as name only in demo storage.");
  });
  $("pf-docFiles").addEventListener("change", async ev => {
    const items = await readFiles(ev.target.files, 1500000);
    docItems = docItems.concat(items); paintUploads();
    if (items.some(i => i.tooLarge)) toast("A document over 1.5 MB was kept as name only in demo storage.");
  });
  document.getElementById("petForm").addEventListener("input", paintRisk);
  paintUploads(); paintRisk();
  const del = $("deletePet");
  if (del) del.addEventListener("click", () => {
    if (!confirm("Delete " + existing.name + "? This removes the listing and campaign.")) return;
    (async () => {
      if (state.backend === "supabase") {
        try { await sbFetch("/rest/v1/pets?id=eq." + encodeURIComponent(existing.id), { method: "DELETE" }); }
        catch (e) { toast("Delete blocked: " + e.message); return; }
      }
      state.pets = state.pets.filter(p => p.id !== existing.id);
      savePets(); toast(existing.name + " deleted."); navigate("#/pets");
    })();
  });
  document.getElementById("petForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const data = collect();
    const err = $("formError");
    const problems = [];
    if (!data.name) problems.push("pet name is required");
    if (!data.shelter) problems.push("shelter / rescuer is required");
    if (data.story.length < 10) problems.push("story needs at least 10 characters");
    if (data.cost <= 0) problems.push("monthly care cost must be above 0");
    if (problems.length) {
      err.textContent = "Please fix: " + problems.join("; ") + "."; err.hidden = false;
      err.scrollIntoView({ behavior: "smooth", block: "center" }); return;
    }
    const now = new Date().toISOString();
    try {
      if (isNew) {
        let pet = { id: uid("pet"), ...data, createdAt: now, updatedAt: now };
        pet = await persistPetRemote(pet, true);
        pet.photoItems = data.photoItems; pet.docItems = data.docItems;
        state.pets.unshift(pet);
        if (!savePets()) return;
        toast(pet.name + " added — " + riskPct(pet) + "% slow-adoption risk. Campaign is live.");
        navigate("#/pets/" + encodeURIComponent(pet.id));
      } else {
        const merged = Object.assign({}, existing, data, { updatedAt: now });
        const saved = await persistPetRemote(merged, false);
        Object.assign(existing, saved, { photoItems: data.photoItems, docItems: data.docItems });
        if (!savePets()) return;
        toast("Saved — " + existing.name + " is now " + riskPct(existing) + "% slow-adoption risk.");
        navigate("#/pets/" + encodeURIComponent(existing.id));
      }
    } catch (e) {
      err.textContent = "Could not save to database: " + e.message; err.hidden = false;
    }
  });
}

/* ---------------- pet detail / campaign ---------------------------------- */
function viewDetail(p) {
  if (!p) {
    main().innerHTML = '<div class="card empty"><h1>Pet not found</h1><p><a href="#/pets">Back to search</a></p></div>';
    return;
  }
  const text = encodeURIComponent(shareText(p));
  const url = encodeURIComponent(petUrl(p));
  const gallery = (p.photoItems && p.photoItems.length)
    ? '<div class="gallery">' + p.photoItems.map(it =>
        "<figure>" + (it.dataUrl ? '<img src="' + it.dataUrl + '" alt="Photo of ' + esc(p.name) + '">' : "") +
        "<figcaption>" + esc(it.name) + "</figcaption></figure>").join("") + "</div>"
    : '<p class="hint">No uploaded photos yet — <a href="#/pets/' + encodeURIComponent(p.id) + '/edit">add photos in Edit</a>. ' +
      "Listing says " + (+p.photos || 0) + " photo(s) ready.</p>";
  const docs = (p.docItems && p.docItems.length)
    ? '<ul class="doc-list">' + p.docItems.map(it =>
        "<li><span>📄 " + esc(it.name) + ' <span class="hint">(' + fmtSize(it.size || 0) + ")</span></span>" +
        (it.dataUrl ? '<a href="' + it.dataUrl + '" download="' + esc(it.name) + '">Download</a>' : '<span class="hint">metadata only</span>') +
        "</li>").join("") + "</ul>"
    : '<p class="hint">No immunisation documents uploaded yet.</p>';
  main().innerHTML =
    '<div class="page-head"><div><h1>' + esc(p.name) + " " + riskBadge(p) + "</h1>" +
    "<p>" + esc(p.shelter) + " · " + (p.type === "dog" ? "Dog" : "Cat") + " · " + ageLabel(p.age) +
    ' · <span class="badge b-status">' + esc(p.status) + "</span></p></div>" +
    '<div class="actions" style="margin:0"><a class="btn btn-ghost" href="#/pets">← Search</a>' +
    '<a class="btn btn-ghost" href="#/pets/' + encodeURIComponent(p.id) + '/edit">✏️ Edit pet</a>' +
    '<a class="btn" href="#/pets/' + encodeURIComponent(p.id) + '/sponsor">💜 Sponsor ' + esc(p.name) + "</a></div></div>" +
    '<div class="detail-grid"><div>' +
      '<section class="card">' + coverHtml(p) +
      '<h2 style="margin-bottom:6px">About ' + esc(p.name) + "</h2><p>" + esc(p.story) + "</p>" +
      "<h3>Photos</h3>" + gallery + "<h3>Immunisation / vet documents</h3>" + docs + "</section>" +
      '<section class="card"><h2 style="margin-top:0">Fix first — listing checklist</h2>' +
      '<ul class="checklist">' + fixesFor(p).map(f => "<li>" + esc(f) + "</li>").join("") + "</ul>" +
      '<p class="hint">Checklist is listing-quality guidance; the risk % itself comes from the validated model.</p></section>' +
      '<section class="card"><h2 style="margin-top:0">Ask about adopting ' + esc(p.name) + "</h2>" +
      '<form id="inquiryForm"><div class="form-grid">' +
      '<div><label for="inq-name">Your name</label><input id="inq-name" required></div>' +
      '<div><label for="inq-contact">Email or phone</label><input id="inq-contact" required></div>' +
      '<div class="full"><label for="inq-msg">Message</label><textarea id="inq-msg" placeholder="Tell the shelter about your home…"></textarea></div>' +
      '</div><div class="actions"><button class="btn" type="submit">Send adoption inquiry</button></div>' +
      '<p class="hint">Demo: inquiries are saved in this browser. Production: stored in the database and shown to shelter staff.</p></form></section>' +
    "</div><aside>" +
      '<section class="card"><h2 style="margin-top:0">Sponsor campaign</h2>' +
      '<div class="bar" role="progressbar" aria-valuenow="' + progress(p) + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + progress(p) + '%"></i></div>' +
      "<p><b>" + money(p.raised) + "</b> of <b>" + money(p.cost) + "</b> monthly care sponsored (" + progress(p) + "%)</p>" +
      '<a class="btn btn-block" href="#/pets/' + encodeURIComponent(p.id) + '/sponsor">Sponsor ' + esc(p.name) + "</a>" +
      '<p class="hint">Tiers are ¼, ½ and full monthly care cost. Payment is simulated in this demo — ' +
      "in production donors pay on the provider's hosted checkout; card details never touch RescueBoost.</p></section>" +
      '<section class="card"><h2 style="margin-top:0">Health &amp; care</h2><dl class="kv">' +
      "<dt>Health</dt><dd>" + esc(p.health) + "</dd>" +
      "<dt>Vaccinated</dt><dd>" + esc(p.vaccinated) + "</dd>" +
      "<dt>Dewormed</dt><dd>" + esc(p.dewormed) + "</dd>" +
      "<dt>Sterilised</dt><dd>" + esc(p.sterilised) + "</dd>" +
      "<dt>Photos</dt><dd>" + (+p.photos || 0) + "</dd>" +
      "<dt>Care cost</dt><dd>" + money(p.cost) + " / month</dd></dl></section>" +
      '<section class="card"><h2 style="margin-top:0">Share this campaign</h2><div class="share-row">' +
      '<a class="btn btn-ghost btn-small" target="_blank" rel="noopener" href="https://wa.me/?text=' + text + '">WhatsApp</a>' +
      '<a class="btn btn-ghost btn-small" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=' + url + '">Facebook</a>' +
      '<a class="btn btn-ghost btn-small" target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?text=' + text + '">X</a>' +
      '<button class="btn btn-ghost btn-small" type="button" id="copyLink">Copy link</button>' +
      '<button class="btn btn-ghost btn-small" type="button" id="copyInsta">Copy Instagram caption</button>' +
      '</div><p class="hint">Instagram has no web share button — copy the caption, post a photo of ' +
      esc(p.name) + ", and paste it.</p></section>" +
    "</aside></div>";
  const copy = async (value, msg) => {
    try { await navigator.clipboard.writeText(value); toast(msg); }
    catch (e) { prompt("Copy this:", value); }
  };
  document.getElementById("copyLink").addEventListener("click", () => copy(petUrl(p), "Campaign link copied."));
  document.getElementById("copyInsta").addEventListener("click", () =>
    copy(shareText(p) + " #AdoptDontShop #RescueBoost", "Instagram caption copied — paste it into your post."));
  document.getElementById("inquiryForm").addEventListener("submit", ev => {
    ev.preventDefault();
    state.inquiries.unshift({
      id: uid("inq"), petId: p.id, petName: p.name,
      name: document.getElementById("inq-name").value.trim(),
      contact: document.getElementById("inq-contact").value.trim(),
      message: document.getElementById("inq-msg").value.trim(),
      createdAt: new Date().toISOString()
    });
    saveInquiries();
    if (state.backend === "supabase" && p.shelterId) {
      const last = state.inquiries[0];
      sbFetch("/rest/v1/adoption_inquiries", { method: "POST", body: JSON.stringify({
        pet_id: p.id, shelter_id: p.shelterId, name: last.name,
        contact: last.contact, email: last.contact, message: last.message, status: "new" }) })
        .catch(e => toast("Inquiry saved locally; database: " + e.message));
    }
    toast("Inquiry saved — the shelter can follow up with you.");
    ev.target.reset();
  });
}

/* ---------------- payment screen (simulated provider checkout) ----------- */
function viewSponsor(p) {
  if (!p) {
    main().innerHTML = '<div class="card empty"><h1>Pet not found</h1><p><a href="#/pets">Back to search</a></p></div>';
    return;
  }
  const tiers = [
    { label: "Quarter month", amount: Math.round(p.cost * 0.25) },
    { label: "Half month", amount: Math.round(p.cost * 0.5) },
    { label: "Full month", amount: Math.round(p.cost) }
  ];
  let selectedTier = 2, method = "card-provider";
  main().innerHTML =
    '<div class="page-head"><div><h1>Sponsor ' + esc(p.name) + "</h1>" +
    "<p>" + esc(p.shelter) + " · monthly care " + money(p.cost) + " · " +
    money(p.raised) + " already sponsored (" + progress(p) + "%)</p></div>" +
    '<a class="btn btn-ghost" href="#/pets/' + encodeURIComponent(p.id) + '">← Back to ' + esc(p.name) + "</a></div>" +
    '<div class="detail-grid"><section class="card">' +
    '<div id="payError" class="error" hidden></div>' +
    "<h2 style='margin-top:0'>1 · Choose an amount</h2>" +
    '<div class="tiers" id="tiers">' + tiers.map((t, i) =>
      '<button type="button" class="tier' + (i === selectedTier ? " selected" : "") + '" data-tier="' + i + '">' +
      '<span class="amt">' + money(t.amount) + '</span><span class="per">' + t.label + " of care</span></button>").join("") + "</div>" +
    '<label for="pay-custom">Or enter your own amount (' + CURRENCY + ")</label>" +
    '<input id="pay-custom" type="number" min="1" step="1" placeholder="e.g. 50">' +
    "<h2>2 · Your details (for the receipt)</h2>" +
    '<div class="form-grid"><div><label for="pay-name">Donor name</label>' +
    '<input id="pay-name" autocomplete="name" value="' + esc(state.user ? state.user.name : "") + '"></div>' +
    '<div><label for="pay-email">Email</label>' +
    '<input id="pay-email" type="email" autocomplete="email" value="' + esc(state.user ? state.user.email : "") + '"></div></div>' +
    "<h2>3 · Payment method</h2>" +
    '<div class="methods" id="methods">' +
      methodBtn("card-provider", "💳 Card via payment provider", "Stripe-style hosted checkout with 3-D Secure. You would leave RescueBoost to pay.") +
      methodBtn("paypal", "🅿️ PayPal", "Redirect to PayPal to approve the donation.") +
      methodBtn("ewallet", "📱 Local e-wallet", "Touch 'n Go / GrabPay-style wallet approval on your phone.") +
    "</div>" +
    '<div class="secure-note"><span aria-hidden="true">🔒</span><span><b>Card details never touch RescueBoost.</b> ' +
    "This screen has no card fields. In production you pay on the provider's PCI-DSS hosted checkout; " +
    "money settles to the verified shelter account, fees are disclosed before payment, and a signed " +
    "provider webhook confirms the donation before it is marked paid. <b>This demo is simulated — no real money moves.</b></span></div>" +
    '<div class="actions"><button class="btn" id="payBtn" type="button">Continue to provider checkout · <span id="payTotal"></span></button></div>' +
    '</section><aside><section class="card">' + coverHtml(p) +
    "<h2>" + esc(p.name) + " " + riskBadge(p) + "</h2><p>" + esc(p.story) + "</p>" +
    '<div class="bar"><i style="width:' + progress(p) + '%"></i></div>' +
    '<p class="hint">' + money(p.raised) + " of " + money(p.cost) + " sponsored this month.</p>" +
    "</section></aside></div>" +
    '<section class="card" id="receiptCard" hidden></section>';
  function methodBtn(id, title, sub) {
    return '<button type="button" class="method' + (method === id ? " selected" : "") + '" data-method="' + id + '">' +
      "<span><b>" + title + "</b><span>" + sub + "</span></span></button>";
  }
  const amount = () => {
    const custom = parseFloat(document.getElementById("pay-custom").value);
    return custom > 0 ? custom : tiers[selectedTier].amount;
  };
  const paintTotal = () => { document.getElementById("payTotal").textContent = money(amount()); };
  document.querySelectorAll("[data-tier]").forEach(b => b.addEventListener("click", () => {
    selectedTier = +b.getAttribute("data-tier");
    document.getElementById("pay-custom").value = "";
    document.querySelectorAll("[data-tier]").forEach(x =>
      x.classList.toggle("selected", +x.getAttribute("data-tier") === selectedTier));
    paintTotal();
  }));
  document.getElementById("pay-custom").addEventListener("input", paintTotal);
  document.querySelectorAll("[data-method]").forEach(b => b.addEventListener("click", () => {
    method = b.getAttribute("data-method");
    document.querySelectorAll("[data-method]").forEach(x =>
      x.classList.toggle("selected", x.getAttribute("data-method") === method));
  }));
  paintTotal();
  document.getElementById("payBtn").addEventListener("click", () => {
    const err = document.getElementById("payError"); err.hidden = true;
    const amt = amount();
    const donor = document.getElementById("pay-name").value.trim();
    const email = document.getElementById("pay-email").value.trim();
    if (!(amt > 0)) { err.textContent = "Choose or enter an amount above 0."; err.hidden = false; return; }
    if (!donor || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      err.textContent = "Enter your name and a valid email for the receipt."; err.hidden = false; return;
    }
    const btn = document.getElementById("payBtn");
    btn.disabled = true; btn.textContent = "Opening simulated provider checkout…";
    // Simulated provider round-trip. Production: redirect to the provider's
    // hosted checkout, then confirm via signed webhook + idempotency key.
    setTimeout(async () => {
      let remoteStatus = "paid (simulated)";
      if (state.backend === "supabase" && p.shelterId) {
        try {
          await sbFetch("/rest/v1/donations", { method: "POST", body: JSON.stringify({
            pet_id: p.id, shelter_id: p.shelterId, donor_name: donor,
            donor_email: email, amount: amt, amount_cents: Math.round(amt*100), currency: "MYR", provider: method,
            status: "pending", idempotency_key: uid("idem") }) });
          remoteStatus = "pending provider confirmation";
        } catch (e) { remoteStatus = "local only — database: " + e.message; }
      }
      const donation = {
        id: uid("don"), petId: p.id, petName: p.name, shelter: p.shelter,
        amount: amt, donor, email, method, status: remoteStatus,
        idempotencyKey: uid("idem"), createdAt: new Date().toISOString()
      };
      state.donations.unshift(donation);
      if (state.backend !== "supabase") {
        p.raised = (+p.raised || 0) + amt;
        if (p.status === "available" && p.raised >= p.cost) p.status = "sponsored";
      }
      p.updatedAt = new Date().toISOString();
      saveDonations(); savePets();
      const receipt = document.getElementById("receiptCard");
      receipt.hidden = false;
      receipt.innerHTML = '<div class="receipt"><div class="big" aria-hidden="true">🎉</div>' +
        "<h2>Thank you, " + esc(donor) + "!</h2>" +
        "<p>Simulated donation of <b>" + money(amt) + "</b> to <b>" + esc(p.name) + "</b> (" +
        esc(p.shelter) + ") via " + esc(method) + " is recorded.</p>" +
        '<p>Receipt <span class="rid">' + esc(donation.id) + "</span></p>" +
        "<p>" + esc(p.name) + " is now " + money(p.raised) + " of " + money(p.cost) +
        " sponsored (" + progress(p) + "%).</p>" +
        '<div class="actions" style="justify-content:center">' +
        '<a class="btn" href="#/pets/' + encodeURIComponent(p.id) + '">Back to ' + esc(p.name) + "</a>" +
        '<a class="btn btn-ghost" href="#/donations">View donations</a></div></div>';
      receipt.scrollIntoView({ behavior: "smooth" });
      btn.disabled = false; btn.innerHTML = 'Continue to provider checkout · <span id="payTotal"></span>';
      paintTotal();
      toast("Donation recorded (simulated).");
    }, 900);
  });
}

/* ---------------- donations screen --------------------------------------- */
function viewDonations() {
  const rows = state.donations;
  const total = rows.reduce((s, d) => s + (+d.amount || 0), 0);
  main().innerHTML =
    '<div class="page-head"><div><h1>Donations</h1>' +
    "<p>" + rows.length + " donation(s) · " + money(total) + " total (simulated in demo mode).</p></div>" +
    '<a class="btn" href="#/pets">Sponsor a pet</a></div>' +
    '<section class="card">' + (rows.length
      ? '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Pet</th><th>Shelter</th>' +
        "<th>Donor</th><th>Method</th><th>Amount</th><th>Status</th><th>Receipt</th></tr></thead><tbody>" +
        rows.map(d => "<tr><td>" + esc(String(d.createdAt).slice(0, 10)) + "</td>" +
          '<td><a href="#/pets/' + encodeURIComponent(d.petId) + '">' + esc(d.petName) + "</a></td>" +
          "<td>" + esc(d.shelter) + "</td><td>" + esc(d.donor) + "</td><td>" + esc(d.method) + "</td>" +
          "<td><b>" + money(d.amount) + "</b></td><td>" + esc(d.status) + "</td>" +
          "<td><code>" + esc(d.id) + "</code></td></tr>").join("") +
        "</tbody></table></div>"
      : '<div class="empty"><h2>No donations yet</h2><p>Open a pet campaign and sponsor their care.</p></div>') +
    '<p class="hint">Production: donations are written by the payment provider webhook ' +
    "(signature-verified, idempotent) — never trusted from the browser alone.</p></section>" +
    (state.inquiries.length
      ? '<section class="card"><h2 style="margin-top:0">Adoption inquiries</h2><div class="table-wrap"><table>' +
        "<thead><tr><th>Date</th><th>Pet</th><th>Name</th><th>Contact</th><th>Message</th></tr></thead><tbody>" +
        state.inquiries.map(i => "<tr><td>" + esc(String(i.createdAt).slice(0, 10)) + "</td><td>" + esc(i.petName) +
          "</td><td>" + esc(i.name) + "</td><td>" + esc(i.contact) + "</td><td>" + esc(i.message) + "</td></tr>").join("") +
        "</tbody></table></div></section>" : "");
}

/* ---------------- boot --------------------------------------------------- */
if (typeof document !== "undefined") {
  loadState();
  document.getElementById("logoutBtn").addEventListener("click", () => {
    clearSession(); toast("Logged out. Your saved pets and edits stay in this browser.");
    navigate("#/login");
  });
  if (!location.hash) location.hash = state.user ? "#/dashboard" : "#/login";
  render();
  restoreSbSession().then(() => { if (state.backend === "supabase") render(); });
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = { MODEL, features, slowRisk, riskPct, riskBand, fixesFor, seedPets, mapPetRow, petToRow, ageMonthsFromLabel };
}
