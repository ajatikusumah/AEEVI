# Website resmi AEEVI

Website publik Asosiasi Epidemiologi dan Ekonomi Veteriner Indonesia: https://aeevi.org/.

## Struktur
- Beranda: `index.html`
- Tentang AEEVI: profil, sejarah, struktur pengurus, dokumen kelembagaan, dan ART 2026.
- Kegiatan & CPD: `activities.html` (URL lama `cpd.html` mengarah ke bagian CPD).
- Knowledge Hub: `publications.html`, direktori `health-watch.html`, dan arsip Update Informasi Seputar Vet Epi dan Eko Vet (URL lama dipertahankan).
- Keanggotaan: `membership.html` untuk informasi dan akses ke portal terpisah `gabungAEEVI/`.
- Kontak: `contact.html`.

Halaman publik menggunakan HTML, CSS, dan JavaScript. Navigasi bersama tersedia tanpa JavaScript; menu mobile, pencarian/filter Knowledge Hub, dan arsip interaktif ditingkatkan dengan JavaScript. `sitemap.xml` memuat URL publik kanonik.

## Menjalankan lokal
```bash
python3 -m http.server 8080
```
Buka http://localhost:8080. Portal anggota menggunakan pengaturan dan layanan tersendiri; perubahan halaman publik tidak berarti pengaturan registrasi atau data anggota ikut berubah.
