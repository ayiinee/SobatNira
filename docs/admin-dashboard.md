# Dashboard superadmin

`apps/admin` adalah aplikasi web (React + Vite) untuk superadmin platform. Fase 0 mencakup login, pendaftaran atau verifikasi TOTP, dan `GET /platform/me`. Fase 1 menambahkan halaman pemantauan (lihat di bawah). Desain lengkap ada di [spesifikasi dashboard superadmin](superpowers/specs/2026-12-10-superadmin-dashboard-design.md).

## Menambah superadmin

Akun harus sudah ada di `auth.users`. Jalankan SQL ini sebagai pemilik database, bukan lewat aplikasi.

```sql
INSERT INTO sobatnira.platform_admins(user_id) VALUES ('<uuid dari auth.users>');
```

- Akun superadmin tidak boleh menjadi anggota aktif pabrik. API menolak akun yang memenuhi keduanya.
- Sesi wajib `aal2`: pengguna harus mendaftarkan TOTP pada login pertama, lalu memverifikasinya di setiap sesi. Tanpa MFA, kebijakan `platform` menolak permintaan.
- Untuk mencabut akses, set `is_active = false` pada barisnya.

## Konfigurasi build

Atur variabel berikut saat build (contoh di `apps/admin/.env.example`). Dua variabel terakhir opsional.

| Variabel | Isi |
| --- | --- |
| `VITE_API_BASE_URL` | URL dasar API NestJS |
| `VITE_SUPABASE_URL` | URL proyek Supabase |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Kunci publishable Supabase |
| `VITE_RAILWAY_URL` | Tautan `Railway` di halaman Status sistem (kosong = tidak tampil) |
| `VITE_SENTRY_URL` | Tautan `Sentry` di halaman Status sistem (kosong = tidak tampil) |

Jangan pernah mengisi secret atau kunci `service_role` di build admin. Semua variabel `VITE_*` masuk ke bundel yang dikirim ke browser.

## Halaman Fase 1

Semua halaman hanya-baca (`GET /platform/...`), dijaga `@PlatformOnly(<modul>)`.

| Halaman | Modul | Isi |
| --- | --- | --- |
| Tenant & pabrik | `tenants`, `users` | Daftar tenant, detail pabrik, anggota dan operator (nomor ditampilkan `+62•••1234`). |
| Adopsi | `adoption` | Funnel foto, draf, revisi admin, nota disahkan; median waktu sah; ekspor laporan; pabrik tidak aktif. |
| Kualitas AI | `ai-quality` | Akurasi ekstraksi, kegagalan OCR, latensi, fallback Gemini, foto per nota, field paling sering dikoreksi. |
| Status sistem | `system` | Koneksi layanan, antrean OCR/WhatsApp/laporan, kegagalan terakhir. Dimuat ulang tiap 60 detik; API menyimpan hasil 30 detik. |
| Log audit | `audit` | Aksi superadmin dengan filter rentang dan tenant, paginasi `Muat lagi`. |

Respons tidak pernah memuat `extraction`, `envelope`, isi nota, nomor telepon utuh, angka produksi, atau margin.

## Arti metrik

- Nota disahkan = baris `public.document_approvals`. "Pertama kali disahkan" = `MIN(approved_at)` per `document_id`. Pabrik nota = `public.source_documents.factory_id`. Data `intake_documents` tidak dipakai.
- Ekspor laporan lewat agen owner = `sobatnira.report_exports` dengan `delivery_target IS NOT NULL`.
- Latensi OCR = `(envelope->'processing'->>'duration_ms')::int`. Fallback Gemini = `(envelope->'processing'->>'reread_attempts')::int > 0`. Keduanya dari `public.extraction_attempts` dengan `envelope IS NOT NULL`. Percobaan gagal = `error_code IS NOT NULL`.
- `% tanpa koreksi` = nota disahkan tanpa koreksi admin maupun operator dibagi nota disahkan. `Gagal OCR` = percobaan gagal dibagi seluruh percobaan.
- Rentang tanggal: `from`/`to` berformat `YYYY-MM-DD`, batas hari Asia/Jakarta, `to` inklusif. Default 30 hari terakhir. Maksimal 180 hari; selain itu API menjawab 400 `Rentang tanggal tidak valid.`
- Paginasi: `limit` default 50, maksimal 100; `cursor` opak; respons `{ items, nextCursor }`, `nextCursor` null di halaman terakhir.
- Angka tanpa data ditampilkan `—`.

## Ambang

Disimpan di `sobatnira.platform_settings`. Sampai layar ubah tersedia di Fase 3, ubah lewat SQL sebagai pemilik database.

| Kunci | Default | Arti |
| --- | --- | --- |
| `inactive_factory_days` | 3 | Pabrik tanpa nota sah selama sekian hari ditandai tidak aktif. |
| `photos_per_note_alarm` | 4 | Rata-rata foto per nota di atas angka ini memicu peringatan. |
| `stuck_job_minutes` | 15 | Job di antrean lebih lama dari ini dihitung macet. |

```sql
UPDATE sobatnira.platform_settings SET value = '5'::jsonb, updated_at = now() WHERE key = 'photos_per_note_alarm';
```

## Deploy Fase 1

Urutan wajib:

1. `npm run db:migrate` di `apps/api` (migrasi bisnis termasuk 048 dan 049).
2. Bila memakai role runtime terpisah, jalankan ulang `apps/api/scripts/database-runtime-grants.sql`.
3. Deploy API.
4. Build dan deploy admin.

Catatan indeks: migrasi 048 membuat indeks `document_approvals(document_id, approved_at)` hanya bila tabel OCR sudah ada. Di lingkungan baru yang menjalankan migrasi bisnis sebelum runner OCR, buat manual setelah runner OCR selesai:

```sql
CREATE INDEX IF NOT EXISTS document_approvals_document_approved_idx
  ON public.document_approvals(document_id, approved_at);
```

## Deploy

Build dengan `npm run build` dari `apps/admin`, lalu sajikan folder `dist/` sebagai situs statis. Atur SPA fallback agar semua rute yang tidak cocok dengan file mengembalikan `index.html`.

Tambahkan domain admin ke `CORS_ORIGINS` di API. CORS bukan batas keamanan; yang melindungi data adalah kebijakan `platform` (token Supabase, `aal2`, baris aktif di `platform_admins`, bukan anggota pabrik).

## Batasan saat ini

Celah Fase 1: kesehatan worker dan bridge WhatsApp hanya terlihat lewat angka antrean (queued/stuck/lastSentAt), belum ada heartbeat tersendiri.

Pembatas laju 120 permintaan per 60 detik per superadmin disimpan di memori, jadi berlaku per instance API. Pindahkan ke penyimpanan bersama jika API berjalan lebih dari satu instance.

## Tes

- `cd apps/admin && npm test && npm run build`
- `cd apps/api && npm run test:platform-db` (memakai `DATABASE_URL` dari env atau `.env` root. Arahkan ke PostgreSQL loopback lokal yang sudah dimigrasi, bukan database bersama. Tes menolak host selain `127.0.0.1`, `localhost`, atau `[::1]`)
