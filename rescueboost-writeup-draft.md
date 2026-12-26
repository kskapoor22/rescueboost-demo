# RescueBoost — find the pets most likely to be overlooked, then fund their care

*Draft for Kaggle Writeup (limit 1,500 words). Verify competition facts, links and screenshots before submitting. No submission made.*

## Problem
Shelters know some pets wait far longer than others, but attention and donations usually follow the most photogenic listings. In the historical PetFinder.my data (14,993 listings), 49.7% of pets were adopted slowly (90+ days or not adopted). RescueBoost turns that risk into an action list: which pets need help first, what to fix in the listing, and how to raise sponsorship for their real monthly care cost.

## What we built
A working multi-screen web app (live link in submission): shelter login/register, dashboard, Search Pets with search/type/risk/status/shelter filters, sort and pagination, a separate Add Pet screen with photo and immunisation-document uploads and a live risk score, pet campaign pages with a fix-first checklist and share kit (WhatsApp, Facebook, X, copy link, Instagram caption), Edit/Save, a sponsor payment screen with quarter/half/full-month tiers tied to care cost, donation history and adoption inquiries. It is responsive from phone to desktop and designed to paginate for shelters with 10,000+ pets.

## Model and validation
Target: slow adoption, AdoptionSpeed ≥ 3. Five-fold stratified cross-validation (seed 42), out-of-fold predictions, all preprocessing inside folds, identifiers (PetID, RescuerID) excluded, no description text used beyond length. Prior baseline AUC 0.500; the shipped browser logistic model (12 coefficients: type, age, photo count, health, story length, vaccinated/dewormed/sterilised) AUC **0.623**; full logistic 0.678; gradient boosting **0.705**. We ship the weaker transparent model on purpose: it runs offline in the browser at zero inference cost and every input is something a rescuer already knows. Calibration is reported in the notebook; the browser score is a ranking aid, not a precise probability.

Honesty limits: associations are not causes. Sterilised and vaccinated pets score higher risk only because they are older on average (sterilised median age 12 months vs 2 months) — the app says explicitly to vaccinate, deworm and sterilise on veterinary advice. Photo count has a near-zero coefficient once other features are included, so the photo checklist is presented as listing-quality guidance, not a validated effect. Data are historical; no temporal or geographic holdout was possible.

## Money flow and safety
Donors never enter card details in RescueBoost — there are no card fields. In production they pay on a payment provider's hosted checkout (card/PayPal/local e-wallet, 3-D Secure), money settles to the verified shelter account with fees disclosed up front, and RescueBoost never holds funds. The database enforces this: the browser can only insert a donation as *pending*; only a signature-verified server webhook can mark it paid, and idempotency keys prevent double-charges. The demo payment step is simulated and labelled as such. Row Level Security means the public can read live campaigns only, shelter members manage only their own pets, and immunisation documents plus donor/inquiry contact details are staff-only.

## Cost and viability
Static frontend on free hosting, free-tier Postgres/Auth/Storage, in-browser inference: operating cost is **$0 per 1,000 active users** at demo and small-shelter scale, excluding payment-provider percentage fees. That makes the Budget Deployment case: a small shelter can run fundraising without a server bill, and every ringgit raised goes to care minus the disclosed provider fee. Next steps after the competition: pilot with 2–3 real rescuers, provider webhook in production, and image/text features (Pawpularity photos, description sentiment) validated separately before any claim is made.

## Try it
Demo login is shown on the login screen; sample pets are fictional. Add a pet, watch the risk score move as you improve the listing, sponsor a pet, and check that edits survive logout and login.

## Links and test evidence (25 Dec 2026)
- Live app: https://kskapoor22.github.io/rescueboost-demo/app/ (demo login on screen; register a shelter to use the database)
- Code: https://github.com/kskapoor22/rescueboost-demo
- End-to-end test passed 25 Dec 2026: register (email confirmation OFF for demo, 2FA/MFA available to enable) → create shelter/member → add pet → anonymous search finds it → edit persists → sponsor donation inserted **pending only** → browser cannot mark it paid → adoption inquiry → logout/login persistence → test pet hidden as adopted. Payment remains simulated/pending; no real money moved.
- Funds arithmetic (illustrative): 100 pets × RM150/month × 50% sponsored = RM7,500/month; at 1,000 monthly visitors × 2% sponsor conversion × RM75 average = RM1,500/month. Operating cost $0/1,000 users on free tiers (static hosting + Supabase free Postgres/Auth/Storage + browser inference); beyond free-tier limits (database/storage/auth quotas) the next paid tier is the first cost, still small vs funds raised. Payment-provider percentage fees are disclosed and excluded from the $0 operating claim.
- Abuse safeguards: RLS, pending-only donations, idempotency keys, no card storage, staff-only documents/contacts. Rate-limit/CAPTCHA and verified-shelter onboarding are production next steps, disclosed honestly.
