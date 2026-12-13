# Eldiru Qweaz — AI Quiz Assistant

Ekstensi browser Manifest V3 (Microsoft Edge, Google Chrome, dan Brave) beridentitas resmi **Eldiru** untuk memindai seluruh halaman soal quiz **Eldiru Unsoed** (Moodle), menjawab otomatis melalui **Mode Simple 1-klik** (`Ambil → Jawab AI → Isi Jawaban`), menghubungkan langsung **Gemini Web** (di tab browser yang sama / popup), **Gemini API Key**, atau **AGY CLI**, serta melampirkan **+ Konteks Materi Course** (PDF, PPT/PPTX, DOCX, teks, gambar).

Dirancang agar Anda tidak perlu membuka halaman dan melakukan screenshot satu per satu, baik pada pengaturan 1 soal per halaman, 10 soal per halaman, maupun mode review.

---

## Tampilan Ekstensi

### Popup Kontrol (Ambil, Input, & AI + Konteks)

| Tab Ambil (Capture & AI) | Tab Input (Auto-Fill JSON) |
| :---: | :---: |
| ![Popup Tab Ambil](docs/screenshots/popup-capture.png) | ![Popup Tab Input](docs/screenshots/popup-input.png) |

| Tab AI — Gemini Web & + Konteks Materi | Tab AI — AGY CLI & Tombol Bridge |
| :---: | :---: |
| ![Popup Tab AI Gemini Web](docs/screenshots/popup-ai.png) | ![Popup Tab AI AGY CLI Bridge](docs/screenshots/popup-ai-bridge.png) |

### Halaman Gabungan (Viewer)

**Mode Penuh** (dengan tombol **Jawab AI**, **Simpan PDF**, dan **Ekspor**):

![Viewer Mode Penuh](docs/screenshots/viewer-full.png)

**Mode Ringkas** (untuk membaca cepat, mencari soal, atau menyalin per nomor):

![Viewer Mode Ringkas](docs/screenshots/viewer-list.png)

---

## Fitur Utama

- **Ambil Seluruh Halaman Otomatis**
  - Mengumpulkan semua soal pada `attempt.php`, `review.php`, dan `summary.php` lengkap dengan gambar secara offline (Base64 hingga 8 MB per gambar).
  - Mendukung layout 1 soal per halaman, 5/10/N soal per halaman, maupun `showall=1` saat review, serta mendeteksi soal terkunci pada kuis bertipe *Sequential*.
  - Setelah pemindaian selesai, tombol cepat **Copy MD** dan **Lihat Detail** langsung muncul di popup agar Anda bisa langsung menyalin Markdown (+ Prompt AI) ke clipboard tanpa harus membuka halaman detail terlebih dahulu. Jika opsi **Unduh screenshot semua soal (PNG)** dicentang sebelum memindai, halaman detail langsung dibuka untuk mengunduh PNG penuh dan tombol **Unduh SS (PNG)** diaktifkan.
- **Screenshot Penuh PNG & Simpan PDF**
  - **Unduh SS (PNG)** (tampil bila checkbox screenshot dicentang dari popup): auto-scroll seluruh halaman gabungan dan menyusun hasilnya ke file PNG beresolusi tajam (menyesuaikan DPI scaling Windows 100%, 125%, 150%).
  - **Pemecahan Cerdas**: jika total tinggi halaman melebihi batas kanvas browser (14.000 px), hasil otomatis dipecah tepat di batas antar kartu soal sehingga tidak ada soal yang terpotong di tengah.
  - Tersedia juga **Simpan PDF** (`window.print()`) pada topbar dan menu **Ekspor**.
- **Viewer Gabungan & Ekspor 3 Format**
  - Beralih cepat antara mode **Penuh** dan **Ringkas**.
  - Pencarian real-time berdasarkan teks soal, pilihan jawaban, atau nomor soal, plus tombol **Salin** per soal.
  - Menu **Ekspor** menyediakan 3 format utama: **Markdown (+ Prompt AI)** (salin atau unduh `.md`), **Teks Biasa** (salin atau unduh `.txt`), dan **Simpan PDF**.
- **Mode Input (Auto-Fill Jawaban)**
  - Hasil ekspor **Markdown (+ Prompt AI)** menyertakan contoh blok JSON agar AI dapat menuliskan rangkuman jawaban yang siap ditempel kembali ke tab **Input**.
  - Menerima input berupa seluruh teks respons AI (otomatis mengekstrak blok kode ```` ```json ````) maupun daftar teks baris seperti `1. a`, `2. b`.
  - Mendukung pengisian otomatis lintas halaman dengan menekan tombol *Next page* resmi Moodle agar jawaban tersimpan, dan **selalu berhenti aman sebelum tombol Finish attempt** agar Anda dapat memeriksa ulang sebelum mengirim.
- **Aturan Humanize Esai Otomatis**
  - Apabila kuis yang diekspor mengandung minimal satu soal bertipe `essay`, prompt Markdown otomatis menambahkan panduan penulisan esai natural (melarang tanda hubung panjang/em dash, klise AI, pembuka basa-basi, dan penutup gaya chatbot).

---

## Tipe Soal Moodle / Eldiru yang Didukung

| Tipe Soal Moodle | Ekspor Markdown | Format JSON di Mode Input |
| :--- | :--- | :--- |
| Pilihan Ganda (`multichoice`, `calculatedmulti`, `oumultiresponse`) | Teks soal + seluruh opsi & tanda pilihan | `"1": "a"` atau `["a", "c"]` (multi jawaban) |
| Benar / Salah (`truefalse`) | Teks soal + opsi True/False | `"2": "True"` atau `"False"` |
| Isian Singkat (`shortanswer`) | Teks soal + isian saat ini | `"3": "jawaban singkat"` |
| Numerik & Hitungan (`numerical`, `calculated`, `calculatedsimple`) | Teks soal + pilihan satuan (jika ada) | `"4": "42"` atau `{"value": "42", "unit": "cm"}` |
| Esai (`essay`) | Teks soal + panduan penulisan natural | `"5": "Paragraf 1.\n\nParagraf 2."` |
| Menjodohkan (`match`, `randomsamatch`) | Teks soal + daftar pilihan dropdown tersedia | `"6": {"Pernyataan A": "Pilihan 1"}` |
| Pilih Kata (`gapselect`) | Kalimat dengan `[Slot 1]`, `[Slot 2]` + daftar opsi | `"7": ["kata 1", "kata 2"]` |
| Seret Kata (`ddwtos`) | Kalimat dengan `[Slot 1]` + daftar kata tersedia | `"8": ["kata 1", "kata 2"]` |
| Cloze / Terpadu (`multianswer`) | Kalimat dengan `[Sub 1]`, `[Sub 2]` + opsi tiap sub | `"9": ["opsi 1", "42"]` |
| Mengurutkan (`ordering`) | Daftar item acak | `"10": ["Item pertama", "Item kedua"]` |
| Kode / Pemrograman (`coderunner`) | Teks soal + kode awal | `"11": "def sqr(x):\n    return x * x"` |
| Deskripsi (`description`) | Teks informasi (ditandai non-soal) | Dilewati otomatis saat Mode Input |
| Drag-and-Drop Gambar (`ddimageortext`, `ddmarker`) | Teks soal + catatan manual | Dikerjakan manual di halaman Eldiru |

---

## Cara Instalasi (Chrome / Edge / Brave)

Ekstensi ini dipasang menggunakan mode pengembang (*Load unpacked*):

### 1. Unduh Kode Proyek

**Opsi A (Git Clone):**
```bash
git clone https://github.com/iqsanazhr/eldiru-qweaz-ai.git
```

**Opsi B (Download ZIP):**
1. Klik tombol **Code** > **Download ZIP** di halaman repositori GitHub ini.
2. Ekstrak file ZIP ke folder permanen di komputer Anda (misalnya `Documents\qweaz`).

### 2. Pasang di Browser

1. Buka halaman ekstensi browser:
   - **Google Chrome:** `chrome://extensions`
   - **Microsoft Edge:** `edge://extensions`
   - **Brave:** `brave://extensions`
2. Aktifkan sakelar **Developer mode** (Mode pengembang) di pojok kanan atas.
3. Klik tombol **Load unpacked** (Muat yang belum dibuka).
4. Pilih folder hasil clone atau ekstrak (`qweaz`) yang berisi file `manifest.json`.
5. Pin ikon **Qweaz** di toolbar browser agar mudah diakses.

> **Memperbarui Ekstensi:** Jika Anda menarik pembaruan terbaru (`git pull`), buka kembali `chrome://extensions` lalu klik ikon **Reload (↻)** pada kartu ekstensi.

---

## Cara Penggunaan

### A. Ambil Semua Soal, Screenshot PNG, atau Simpan PDF
1. Buka halaman quiz di Eldiru (`attempt.php`, `review.php`, atau `summary.php`).
2. Klik ikon **Qweaz** di toolbar browser.
3. Centang **Unduh screenshot semua soal (PNG)** bila ingin mengunduh gambar PNG penuh setelah pemindaian, atau biarkan tidak dicentang untuk membuka viewer secara manual lewat tombol.
4. Klik **Ambil Semua Soal**. Setelah selesai, klik **Copy MD** untuk langsung menyalin Markdown, atau klik **Lihat Detail** untuk masuk ke tampilan gabungan.

### B. Alur Mode Simple (1-Klik) & Koneksi AI
1. **Mode Simple 1-Klik (`Ambil → Jawab AI → Isi Auto`):**
   - Buka halaman pengerjaan quiz Eldiru (`attempt.php`), buka popup **Eldiru Qweaz**, lalu klik **Mulai Mode Simple**.
   - Ekstensi otomatis memindai seluruh halaman soal, mengirimkannya ke provider AI terpilih (beserta konteks materi course bila aktif), mem-parse JSON murni, lalu mengisi seluruh halaman jawaban secara otomatis (**selalu berhenti aman sebelum tombol Finish attempt**).
2. **Langsung via Tab AI (Terintegrasi — 3 Provider + Konteks Materi):**
   - Buka tab **AI** di popup dan pilih salah satu penyedia:
     - **Gemini Web (seperti Coucou Bridge):** memakai akun Google Gemini yang sudah login di browser tanpa API key & tanpa server tambahan, dengan 3 pilihan posisi tab: **Tab Sama** (tab latar di jendela browser yang sama dengan Eldiru), **Tab Fokus**, atau **Popup Mini** (minimized), plus opsi tutup otomatis.
     - **Gemini API:** memanggil REST API Google Gemini langsung memakai API key dari Google AI Studio (mendukung strict JSON `responseMimeType: "application/json"` serta pengiriman gambar soal & lampiran PDF secara multimodal).
     - **AGY CLI:** menjalankan Antigravity CLI lokal (`agy.exe`) melalui bridge lokal (`http://127.0.0.1:48321`). Jalankan `bridge/install-native-host.cmd` sekali agar tombol **Aktifkan Bridge** / **Matikan Bridge** dapat mengontrol bridge langsung dari popup (atau jalankan `bridge/start-agy-bridge.cmd` secara manual).
   - **+ Konteks Materi Course:** unggah file materi kuliah (`.pdf`, `.ppt`, `.pptx`, `.docx`, `.txt`, `.md`, kode, atau gambar) dan/atau tempel catatan dosen agar AI menjawab mengacu pada materi course (file `.pptx`/`.ppt`/`.docx`/`.pdf` hingga 20 MB langsung terlampir sebagai chip file asli di Gemini Web).
   - **Strict JSON-Only Output:** prompt dan pengaturan API memaksa AI mengembalikan JSON murni `{"answers": {...}}` tanpa teks pembuka/penjelasan agar proses lebih cepat dan langsung ter-parse rapi di tab **Input**.
3. **Manual (Copy-Paste):**
   - Klik **Ambil Soal Saja**, lalu **Copy MD** (atau buka **Lihat Detail** > **Ekspor** > **Salin Markdown (+ Prompt AI)**), tempel respons AI di tab **Input**, lalu klik **Isi Jawaban**.

---

## Struktur Proyek & Pengujian

```text
eldiru-qweaz-ai/
├── manifest.json             # Konfigurasi Manifest V3 (+ nativeMessaging)
├── background.js             # Service worker: scan, auto-fill, AI orchestration, bridge control
├── content.js                # Content script Eldiru: ekstraksi soal, inlining gambar, auto-fill DOM
├── gemini-web-bridge.js      # Content script on-demand untuk https://gemini.google.com/*
├── popup.html/css/js         # Antarmuka popup (tab Ambil, Input, AI + Konteks Materi)
├── viewer.html/css/js        # Halaman gabungan soal, filter, ekspor, Jawab AI, dan stitching PNG
├── lib/
│   ├── parser-utils.js       # Parser Moodle, sanitasi HTML, formatter ekspor, auto-fill DOM
│   └── ai-client.js          # Helper Gemini Web/API/AGY CLI, ekstraktor ZIP PPTX/DOCX, konteks
├── bridge/
│   ├── agy-bridge.mjs        # Server HTTP loopback (127.0.0.1:48321) untuk AGY CLI
│   ├── native-host.mjs/cmd   # Native Messaging Host untuk tombol Aktifkan/Matikan Bridge
│   ├── install-native-host.cmd # Registrasi 1x Native Messaging Host (Edge/Chrome/Brave)
│   └── start-agy-bridge.cmd  # Launcher manual AGY CLI Bridge
├── icons/                    # Ikon ekstensi (16px, 48px, 128px)
├── docs/screenshots/         # Cuplikan antarmuka untuk dokumentasi
└── tests/
    └── test-parser.mjs       # Unit test berbasis Node.js test runner
```

Menjalankan unit test (membutuhkan Node.js 20+ tanpa dependensi eksternal):

```bash
node --test tests/test-parser.mjs
```

---

## Privasi & Catatan Penting

- **Berjalan 100% Lokal:** Seluruh pemrosesan soal, penyimpanan sementara (`chrome.storage.local`), dan pembuatan gambar/ekspor dilakukan di browser Anda sendiri tanpa mengirim data ke server pihak ketiga.
- **Tidak Pernah Submit Otomatis:** Mode Input selalu berhenti sebelum tombol *Finish attempt* agar kendali akhir pengiriman ujian tetap berada di tangan Anda.
- **Kuis Sequential:** Pada pengaturan kuis Moodle yang mengunci navigasi ke halaman berikutnya (*Sequential*), browser hanya dapat memindai halaman yang sedang atau sudah terbuka.
