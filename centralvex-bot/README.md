# CENTRALVEX BOT (WhatsApp) — by centralvex

Media (premium): .stcaudio (reply video / link) | .download <link> | .mp3 <link> | .brat <teks> | .bratvid <teks> | .stc [teks] (reply foto/video)
Owner: .addprem (62xxx / all di grup) | .undprem | .listprem | .self on/off | .setbanner | .rvo | .stcmode | .update | .restart | .logs

## Mode aman 1 nomor (self-bot, DEFAULT AKTIF)
Bot ini sekarang default-nya dipasang di **nomor WA Bos sendiri** (1 nomor):
- Hanya Bos yang bisa memakai bot (ketik `.bot ...` di chat mana pun, bot membalas sebagai nomor Bos). Pengecualian satu-satunya: nomor yang Bos tambah lewat `.bot add akses 62xxx` boleh memakai `.bot` saja.
- Pesan orang lain **diabaikan diam-diam**: tidak ada auto-reply, menu publik, welcome/goodbye grup, fake typing, atau notifikasi antidelete atas nama Bos.
- Ini mode paling aman untuk nomor utama. Tetap jangan spam/blast/tagall berlebihan, jalur Baileys itu unofficial dan nomor bisa kena banned.
- Kalau bot dipindah ke **nomor khusus bot** dan mau mode public lagi, set Variables di Railway: `SAFE_SELF_BOT=0`, lalu redeploy.

## Deploy di Railway (tanpa Termux, jalan 24 jam)
1. Buat project baru di Railway → Deploy from GitHub repo atau "Empty project" lalu upload lewat Railway CLI / drag folder ini.
2. Di tab Variables, tambahkan:
   - CVX_PHONE = nomor WA yang dipasang bot. Mode aman 1 nomor: isi nomor WA Bos sendiri.
3. Tambahkan Volume (tab Volumes), mount path: /app/session — ini WAJIB, kalau tidak sesi hilang tiap redeploy dan harus pairing ulang.
   Tambahkan Volume kedua untuk /app/data (menyimpan premium list, banner, mode self).
4. Deploy. Buka tab Logs, cari baris "KODE PAIRING: xxxx-xxxx". Masukkan kode itu di WhatsApp bot:
   Perangkat tertaut → Tautkan dengan nomor telepon → masukkan kode.
5. Setelah "✅ Bot online" muncul di log, bot siap. Railway otomatis restart bot kalau crash.

## Lokal / Termux (opsional, kalau tidak pakai Railway)
npm install
npm start        # pairing pertama kali
bash start.sh    # jalan terus-menerus, auto-restart (lihat README lama di repo)

## Owner Function Manager

Commands (owner only):
- Reply to a **plain text message** with `.save <name>` to save it as a reusable text template.
- `.testfunc <name> 62xxxxxxxxxx 1` sends that saved text once to the specified WhatsApp number.
- `.listfunc` lists saved templates.
- `.delfunc <name>` deletes a saved template.

Templates are stored in `data/functions.json`. This feature intentionally stores and sends plain text only; it does not evaluate JavaScript or execute pasted functions. Sending is limited to one message per command.

## Perintah `.bot` — asisten AI Bos CentralVex (baru)

Satu perintah untuk semua: **`.bot <suruh / tanya apa saja>`**

- `.bot woiii` — sapa bot (Bos dipanggil "Bos" dan dipuji 👑)
- `.bot jelaskan ...` — tanya apa saja, ada ingatan obrolan per chat
- `.bot buat web toko sepatu namanya tokoku` — web/game HTML tampil langsung di chat
  seperti `.slot` (func HTML/richResponse), plus link `/p/<id>` kalau Railway
  punya public domain. Kalau Bos kasih nama, otomatis disimpan jadi menu `.tokoku`.
- `.bot buat video kota neon three js` — animasi Three.js di chat + file MP4 (ffmpeg)
- `.bot buat apk kasir sederhana` — bot tanya pilihan dulu:
  1 Flutter, 2 React Native/Expo, 3 Kotlin native, 4 WebView (HTML jadi APK).
  Balas angkanya saja. Bot mengirim ZIP project lengkap dengan workflow
  GitHub Actions **Build APK** — upload ke GitHub, jalankan workflow,
  download artifact `app-debug.apk`. (Railway tidak punya Android SDK/Flutter,
  jadi APK final memang di-build di GitHub Actions, bukan di Railway.)
- `.bot tampilan` — dashboard bot (HTML). `.bot tambah button Promo .promo`,
  `.bot hapus button Promo`, `.bot ganti warna jadi biru`, `.bot ganti judul jadi X`
  mengubah tampilan sendiri tanpa AI. `.bot ubah tampilan <instruksi bebas>`
  membuat AI mengedit HTML terakhir lalu mengirim tampilan barunya.
- `.bot status` — cek AI online/off dan kapan reset.

### Akses (khusus Bos + yang Bos izinkan)
Default hanya Bos CentralVex (`6285726893424`, di `config.js`) yang bisa pakai `.bot`.

- `.bot add akses 62812xxxxxxx` — kasih akses (bisa juga tag/reply orangnya)
- `.bot del akses 62812xxxxxxx` — cabut akses
- `.bot list akses` — daftar akses

Akses, ingatan, tampilan, dan project web tersimpan di folder `data/`
(pasang Railway Volume di `/app/data` supaya tidak hilang saat redeploy).

### AI & mode OFF saat kuota habis
Tanpa API key pun jalan: fallback ke endpoint AI gratis yang sudah dipakai
command AI lain di bot ini. Untuk yang lebih stabil/cepat, isi salah satu
di Railway Variables (jangan tulis key di kode):

- `GROQ_API_KEY` (gratis, disarankan) — opsional `BOT_AI_MODEL`
- atau `BOT_AI_API_KEY` + `BOT_AI_BASE_URL` + `BOT_AI_MODEL` (OpenAI-compatible)
- `BOT_AI_FREE=off` — matikan endpoint gratis
- `BOT_AI_DAILY_LIMIT=300` — batas pemakaian AI per hari (0 = tanpa batas)
- `BOT_AI_OFF_MINUTES=60` — lama OFF kalau provider tidak memberi jam reset
- `BOT_PUBLIC_URL=https://domainmu` — kalau link web mau pakai domain sendiri

Kalau kuota habis / semua provider gagal, `.bot` otomatis **OFF** sampai
waktu reset dari provider (header `Retry-After`/rate-limit dibaca kalau ada;
kalau tidak ada, dipakai perkiraan dan bot bilang itu perkiraan).
Selama OFF, setiap `.bot ...` dijawab dengan sisa waktu tunggu dan jam
bisa dipakai lagi (WITA). Bos bisa `.bot off 2 jam` / `.bot on` manual.
Web/video/APK template lokal dan ubah button/judul/warna tetap bisa saat AI OFF.

Tes lokal tanpa WhatsApp: `BOT_AI_FREE=off npm run test:bot`
