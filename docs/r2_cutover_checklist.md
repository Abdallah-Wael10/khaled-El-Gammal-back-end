# R2 cutover & decommission checklist

Operational gates for the Cloudinary → R2 migration. Code changes are separate; this tracks deploy and data safety.

## Phase 0 — Preconditions

- [ ] R2 bucket `khaled-el-gammal-media` exists
- [ ] Custom domain `media.khaledelgammal.com` is Active
- [ ] CORS allows production origins + `http://localhost:3000` (add Vercel preview only if needed)
- [ ] Scoped R2 API token (Object Read & Write on this bucket only)
- [ ] Backend `.env` / Render env filled from `.env.example` (`R2_*`)
- [ ] Mongo backup path confirmed (Atlas snapshot or `mongodump`) before any rewrite

## Phase 3 — Production write cutover

- [ ] Deploy backend with R2 env vars set
- [ ] Confirm new product/gallery/customize uploads return `https://media.khaledelgammal.com/...`
- [ ] Confirm existing Cloudinary URLs still load on the site
- [ ] Soak 1–3 days: watch upload errors and missing-image reports
- [ ] **Do not** rewrite Mongo yet
- [ ] **Do not** remove Cloudinary credentials yet

**Rollback:** redeploy previous backend revision (or temporarily restore Cloudinary upload in facade). R2 objects already written can stay.

## Phase 4 — Legacy copy

- [ ] Run dry-run inventory: `npm run migrate:cloudinary-to-r2 -- --dry-run`
- [ ] Run copy: `npm run migrate:cloudinary-to-r2`
- [ ] Review `migration-output/*.jsonl` for failures
- [ ] Spot-check public URLs on the media domain
- [ ] Cloudinary assets remain untouched

## Phase 5 — Mongo rewrite

- [ ] Fresh DB backup completed
- [ ] Run dry-run:
  `npm run migrate:rewrite-media-urls -- --map=migration-output/<mapping>.jsonl --dry-run`
- [ ] Review rewrite report; resolve any `missing` rows
- [ ] Run rewrite without `--dry-run`
- [ ] Verify shop, product detail, gallery, customize/admin
- [ ] Keep mapping JSONL for rollback (restore Cloudinary URLs from map if needed)

## Phase 6 — Decommission Cloudinary (after ≥7 day stable window)

Only when unresolved mappings = 0 and the live site has no Cloudinary image refs:

- [ ] `npm run migrate:check-cloudinary-refs` exits 0 (`readyToDecommission: true`)
- [ ] Remove Cloudinary env vars from Render
- [ ] Remove `cloudinary` package and `config/cloudinary.js`
- [ ] Simplify `utils/mediaUpload.js` destroy path to R2-only
- [ ] Remove Cloudinary hostname from frontend `next.config.mjs` remotePatterns
- [ ] Cancel Cloudinary account only after the above

**Note:** New uploads already use R2 only (`utils/mediaUpload.js` → `services/storage/r2Storage.js`). Cloudinary remains only for dual-delete of legacy URLs and the migration scripts until this phase.
