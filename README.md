<p align="center"><img src="docs/banner.svg" alt="Sua: kirim link, langsung bersua" width="100%"></p>

<p align="center">
  <img src="https://img.shields.io/badge/API-Rust%20%2B%20Axum-b7410e?logo=rust&logoColor=white" alt="API: Rust dan Axum">
  <img src="https://img.shields.io/badge/Web-TypeScript%20%2B%20Vite-3178c6?logo=typescript&logoColor=white" alt="Web: TypeScript dan Vite">
  <img src="https://img.shields.io/badge/Video-LiveKit-ff5d47" alt="Video: LiveKit">
  <img src="https://img.shields.io/badge/Deploy-Vercel-000?logo=vercel" alt="Deploy: Vercel">
</p>

Sua (dari kata *bersua*) adalah aplikasi rapat video berbasis web. Buat meeting, bagikan linknya, dan semua orang bergabung dari browser. Tanpa akun dan tanpa instal aplikasi.

**Situs:** https://sua-meet.vercel.app

![Meeting dengan lima peserta dan panel chat](docs/meeting.png)

## Fitur

- **Untuk semua peserta:** video, audio, share screen, dan chat yang tidak disimpan
- **Untuk host:** ruang tunggu, kunci meeting, bisukan, keluarkan peserta, dan akhiri untuk semua
- **Hemat kuota:** hanya video yang sedang tampil yang diunduh, dengan kualitas sesuai ukurannya
- **Laptop dan HP:** tampilan menyesuaikan layar; maksimal 30 peserta per meeting

<table>
  <tr>
    <td width="72%"><img src="docs/peserta.png" alt="Panel peserta dengan kontrol host"></td>
    <td><img src="docs/hp.png" alt="Tampilan meeting di HP"></td>
  </tr>
  <tr>
    <td align="center">Kontrol host</td>
    <td align="center">Tampilan HP</td>
  </tr>
</table>

## Cara kerja

```mermaid
flowchart LR
  B[Browser peserta] -->|buat meeting, ruang tunggu, izin masuk| A[API Rust di Vercel]
  A --> D[(PostgreSQL di Neon)]
  A -->|kontrol ruangan| L[LiveKit Cloud]
  B <-->|video, audio, chat| L
```

API memeriksa siapa yang boleh masuk, lalu memberi token berumur 10 menit. Video dan audio mengalir langsung antara browser dan LiveKit, tidak lewat Vercel.

| Folder | Isi |
|---|---|
| `web/` | Tampilan (TypeScript, tanpa framework) |
| `server/` | API Rust: meeting, ruang tunggu, LiveKit |
| `api/server.rs` | Titik masuk Vercel Functions |
| `scripts/dev.mjs` | Menjalankan semuanya di laptop |

## Mencoba di laptop

Perlu Node.js dan Rust. Tidak perlu akun apa pun.

```
npm install
npm run dev
```

Buka http://localhost:5173. Saat pertama dijalankan, server LiveKit diunduh ke `.local/` (Windows). Di macOS, pasang dulu dengan `brew install livekit`.

Untuk mencoba sebagai tamu, buka link meeting di jendela penyamaran (incognito). Mode ini hanya bisa dipakai dari laptop itu sendiri, karena browser memblokir kamera di alamat tanpa HTTPS.

## Memasang di internet

1. **Neon** (https://neon.tech): buat proyek di region Singapura, lalu salin *connection string*.
2. **LiveKit Cloud** (https://cloud.livekit.io): buat proyek, lalu buat API key di *Settings > Keys*.
3. **Vercel**: dari folder ini jalankan `npx vercel`, lalu ikuti pertanyaannya.
4. Di dashboard Vercel, buka *Settings > Environment Variables* dan isi `DATABASE_URL`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, dan `LIVEKIT_API_SECRET`.
   Sebaiknya isi juga `CREATE_CODE`, supaya tidak semua orang bisa membuat meeting.
5. Jalankan `npx vercel --prod`. Tabel database dibuat otomatis.

Jangan pernah membagikan isi `.env` atau memasukkannya ke Git.

## Batas paket gratis

Paket gratis LiveKit Cloud (dicek 31 Desember 2026): 5.000 menit peserta per bulan, 50 GB data keluar, dan 100 koneksi bersamaan. Menit dihitung per orang, jadi meeting 5 orang selama 1 jam memakai 300 menit. Kuotanya cukup untuk sekitar 16 meeting seperti itu per bulan.

Paket gratis Vercel hanya untuk pemakaian nonkomersial. Runtime Rust di Vercel masih berstatus beta.

## Belum tersedia

Saat ini belum ada rekaman, jadwal, dan kebijakan privasi. Siapkan setidaknya kebijakan privasi sebelum dibuka untuk umum.

## Keamanan

- Tidak ada akun. Browser yang membuat meeting menjadi host lewat kunci acak 256-bit di cookie HttpOnly; database hanya menyimpan hash-nya. Kalau cookie dihapus, kontrol host atas meeting itu ikut hilang.
- Kalau `CREATE_CODE` diisi, membuat meeting perlu kode akses itu; tamu tetap bebas bergabung lewat link. Tanpa kode, siapa pun bisa membuat meeting dan memakai kuota LiveKit Anda. Percobaan dibatasi 20 per jam per alamat IP.
- Rahasia LiveKit hanya ada di server. Semua aksi host diperiksa di API.
- Nama tamu dihapus setelah 7 hari (saat ada meeting baru dibuat).
- Video terenkripsi selama pengiriman, tetapi tidak end-to-end.
