# R2 cutover & decommission checklist

Operational gates for the Cloudinary → R2 migration. Code changes are separate; this tracks deploy and data safety.

## Phase 0 — Preconditions

- [x] R2 bucket `khaled-el-gammal-media` exists
- [x] Custom domain `media.khaledelgammal.com` is Active
- [x] CORS allows production origins + `http://localhost:3000` (add Vercel preview only if needed)
- [x] Scoped R2 API token (Object Read & Write on this bucket only)
- [x] Backend `.env` / Render env filled from `.env.example` (`R2_*`)
- [x] Mongo backup path confirmed (Atlas snapshot or `mongodump`) before any rewrite

## Phase 3 — Production write cutover

- [x] Deploy backend with R2 env vars set
- [x] Confirm new product/gallery/customize uploads return `https://media.khaledelgammal.com/...`
- [x] Confirm existing Cloudinary URLs still load on the site (during overlap)
- [x] Soak: watch upload errors and missing-image reports
- [x] Mongo rewrite deferred until Phase 5
- [x] Cloudinary credentials kept through Phase 5

**Rollback:** redeploy previous backend revision. R2 objects already written can stay.

## Phase 4 — Legacy copy

- [x] Run dry-run inventory: `npm run migrate:cloudinary-to-r2 -- --dry-run`
- [x] Run copy: `npm run migrate:cloudinary-to-r2`
- [x] Review `migration-output/*.jsonl` for failures
- [x] Spot-check public URLs on the media domain
- [x] Cloudinary assets remain untouched

## Phase 5 — Mongo rewrite

- [x] Fresh DB backup completed
- [x] Run dry-run rewrite and review report
- [x] Run rewrite without `--dry-run`
- [x] Verify shop, product detail, gallery, customize/admin
- [x] Keep mapping JSONL for rollback/audit
- [x] `npm run migrate:check-cloudinary-refs` → `readyToDecommission: true`

## Phase 6 — Decommission Cloudinary from app runtime

- [x] `npm run migrate:check-cloudinary-refs` exits 0 (`readyToDecommission: true`)
- [x] Remove `cloudinary` package and `config/cloudinary.js`
- [x] Simplify `utils/mediaUpload.js` destroy path to R2-only
- [x] Remove Cloudinary hostname from frontend `next.config.mjs` remotePatterns
- [ ] Remove Cloudinary env vars from Render / local `.env` (operator)
- [ ] Cancel Cloudinary account only after deploy is stable (operator)

**Note:** App uploads/deletes use R2 only. Historical `scripts/migrate-cloudinary-to-r2.js` requires a temporary `npm install cloudinary` if ever re-run.
