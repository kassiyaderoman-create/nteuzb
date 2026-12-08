# nteuzb Cloudflare'da

Sayt Netlify'dan Cloudflare Workers'ga ko'chirildi (bepul tarif: oyiga 3 000 daqiqa build, kuniga 100 000 so'rov,
statik fayllar cheksiz).

- **Sahifalar va Content API:** `cloudflare/index.mjs` (Worker). Statik fayllar `.netlify-site/public` dan beriladi,
  faqat dinamik sahifalar va `/api/content/v1/*` Worker'ga tushadi (`wrangler.jsonc` → `run_worker_first`).
- **Ma'lumotlar:** Cloudflare D1 bazasi `nteuzb-content`, bitta `kv` jadvali (`cloudflare/d1-store.mjs`).
  Jadval birinchi so'rovda o'zi yaratiladi.
- **Build:** GitHub'dagi har bir commit'dan keyin Cloudflare o'zi quradi: `npm run build`, keyin `npx wrangler deploy`.
- **Maxfiy qiymatlar** (Worker → Settings → Variables and Secrets): `NTE_ADMIN_PASSWORD` (≥24 belgi),
  `CONTENT_API_SECRET` (≥32 belgi, Render'dagi bilan bir xil). Ixtiyoriy: `GITHUB_SYNC_TOKEN` — admin paneldagi
  "hozir ishga tushirish" tugmasi GitHub Actions'ni ishga tushira olishi uchun.
- **Yangiliklar va katalog sinxronlash:** `.github/workflows/sync.yml` "loop" rejimida har 30 daqiqada ishlaydi (bir marta qo‘lda `job = loop` bilan ishga tushiriladi, keyin o‘zini o‘zi davom ettiradi)
  (yangiliklar har 30 daqiqada, katalog tafsilotlari har soatda, katalog har 2 soatda). Unga GitHub'da
  `CONTENT_API_SECRET` (secret) va `SITE_URL` (variable) kerak. Ishlar `netlify/lib/sync-jobs.mjs` dagi
  o'sha kod, saqlash esa imzolangan `/api/content/v1/admin/store` orqali.
- **Ko'chirish:** `.github/workflows/migrate.yml` eski Netlify saytidagi admin yozuvlarini (promokod, video,
  yangilik, profil, banner va h.k.) bir marta yangi bazaga ko'chiradi.
- Lokal tekshirish: `npm test`.
