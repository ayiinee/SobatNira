# Dashboard superadmin

`apps/admin` adalah aplikasi web (React + Vite) untuk superadmin platform. Fase 0 hanya mencakup login, pendaftaran atau verifikasi TOTP, dan pemanggilan `GET /platform/me`. Desain lengkap ada di [spesifikasi dashboard superadmin](superpowers/specs/2026-12-10-superadmin-dashboard-design.md).

## Menambah superadmin

Akun harus sudah ada di `auth.users`. Jalankan SQL ini sebagai pemilik database, bukan lewat aplikasi.

```sql
INSERT INTO sobatnira.platform_admins(user_id) VALUES ('<uuid dari auth.users>');
```

- Akun superadmin tidak boleh menjadi anggota aktif pabrik. API menolak akun yang memenuhi keduanya.
- Sesi wajib `aal2`: pengguna harus mendaftarkan TOTP pada login pertama, lalu memverifikasinya di setiap sesi. Tanpa MFA, kebijakan `platform` menolak permintaan.
- Untuk mencabut akses, set `is_active = false` pada barisnya.

## Konfigurasi build

Atur tiga variabel berikut saat build (contoh di `apps/admin/.env.example`).

| Variabel | Isi |
| --- | --- |
| `VITE_API_BASE_URL` | URL dasar API NestJS |
| `VITE_SUPABASE_URL` | URL proyek Supabase |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Kunci publishable Supabase |

Jangan pernah mengisi secret atau kunci `service_role` di build admin. Semua variabel `VITE_*` masuk ke bundel yang dikirim ke browser.

## Deploy

Build dengan `npm run build` dari `apps/admin`, lalu sajikan folder `dist/` sebagai situs statis. Atur SPA fallback agar semua rute yang tidak cocok dengan file mengembalikan `index.html`.

Tambahkan domain admin ke `CORS_ORIGINS` di API. CORS bukan batas keamanan; yang melindungi data adalah kebijakan `platform` (token Supabase, `aal2`, baris aktif di `platform_admins`, bukan anggota pabrik).

## Batasan saat ini

Pembatas laju 120 permintaan per 60 detik per superadmin disimpan di memori, jadi berlaku per instance API. Pindahkan ke penyimpanan bersama jika API berjalan lebih dari satu instance.

## Tes

- `cd apps/admin && npm test && npm run build`
- `cd apps/api && npm run test:platform-db` (memakai `DATABASE_URL` dari env atau `.env` root. Arahkan ke PostgreSQL loopback lokal yang sudah dimigrasi, bukan database bersama. Tes menolak host selain `127.0.0.1`, `localhost`, atau `[::1]`)
