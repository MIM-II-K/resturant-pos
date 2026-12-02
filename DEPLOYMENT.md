# Bhatti & Hearth — Restaurant Operations Deployment & Operations Guide

## 1. Architecture Summary

- **Frontend / PWA**: React 19, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query, React Hook Form + Zod, `vite-plugin-pwa` (installable Android/iOS Home Screen app with offline detection and audio kitchen alerts).
- **Database, Real-Time Sync & Auth**: Firebase Firestore (real-time `onSnapshot` listeners + atomic `runTransaction` concurrency guards) and Google Sign-In via Firebase Authentication, enforced by `firestore.rules`.
- **Runtime Server**: `server.ts` (Express on port `3000`, `/api/health` structured readiness endpoint, SPA static serving).
- **Financial & Timezone Precision**: All currency amounts are stored as exact integer **paisa** (`1 NPR = 100 paisa`); operational days and reporting windows use **Asia/Kathmandu (UTC+05:45)**.

---

## 2. Environment & Production Deployment

### Option A: Cloud Run / Node Container
1. Build the production bundle:
   ```bash
   npm ci
   npm run build
   ```
2. Start the production server:
   ```bash
   npm run start
   ```
3. Verify health check:
   ```bash
   curl -f http://localhost:3000/api/health
   ```

### Option B: Docker Compose + HTTPS (Nginx TLS)
1. Place your TLS certificate (`fullchain.pem`) and private key (`privkey.pem`) inside `./certs/`.
2. Launch the stack:
   ```bash
   docker compose up -d --build
   ```
3. Verify HTTPS & health endpoint:
   ```bash
   curl -f https://your-restaurant-domain.com/api/health
   ```

---

## 3. Automated Firestore Backups & Restore

Configure a daily Google Cloud Scheduler job (or server cron at 02:30 AM NPT) exporting the Firestore database to a versioned Cloud Storage bucket:

```bash
# Daily backup export
gcloud firestore export gs://YOUR_BACKUP_BUCKET/bhatti-backups/$(date +%F) \
  --project=gen-lang-client-0362739042 \
  --database=ai-studio-758288b8-aae4-42c5-9ca9-889840b91e35

# Restore from a specific backup snapshot
gcloud firestore import gs://YOUR_BACKUP_BUCKET/bhatti-backups/YYYY-MM-DD \
  --project=gen-lang-client-0362739042 \
  --database=ai-studio-758288b8-aae4-42c5-9ca9-889840b91e35
```

---

## 4. Deploying Security Rules Updates

Whenever `firestore.rules` is modified, lint and verify rules before deploying:

```bash
npx eslint firestore.rules
npx tsx --test src/domain/domain.test.ts firestore.rules.test.ts
```

---

## 5. Two-Phone Operational UAT Checklist

1. **Owner Phone Onboarding**: Sign in as owner (`maeyrung@gmail.com`) and initialize 5 dining tables, Nepali menu items, recipes, and opening ingredient stock.
2. **Cook Phone Onboarding**: In `Settings → Staff`, invite the cook's Google email as `KITCHEN_STAFF`. When the cook signs in, verify they land directly on the Kitchen Station and cannot access `Reports`, `Billing`, or `Settings`.
3. **Peak-Hour Multi-Round Service**: Open a continuous session on Table 1, submit Round 1, accept in Kitchen (verify ingredient reservation), mark Preparing/Ready (verify single consumption), submit Round 2 into the same session, and verify consolidated bill math.
4. **QR Ordering**: Print/open a Table QR link (`/qr/<restaurantId>/<qrToken>`), submit a customer request, and verify the cook sees it in the Kitchen Queue and promotes it to an active round.
5. **Split Payments & Session Close**: Record partial Cash + Fonepay payments, verify unpaid balance guard blocks closing until settled (unless Owner override reason is logged), then close the session and verify Table 1 returns to `AVAILABLE`.
