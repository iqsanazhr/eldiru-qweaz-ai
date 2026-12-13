<div align="center">

  <img src="icons/logo-eldiru.svg" alt="Eldiru Qweaz Logo" width="104" height="104"/>

  # 🎓 Eldiru Qweaz — AI Quiz Assistant

  **Ekstensi browser Manifest V3 beridentitas resmi *Eldiru* dengan desain *KasKu Atmospheric × Royal Cobalt*, alur *Mode Simple 1-Klik* (`Ambil → Jawab AI → Isi Auto`), koneksi AI langsung (**Gemini Web**, **Gemini API**, & **AGY CLI Bridge**), output *Strict JSON*, serta dukungan *+ Konteks Materi Course* (PDF, PPT/PPTX, DOCX, teks & gambar).**

  <p align="center">
    <img src="https://img.shields.io/badge/Manifest-V3-2A5BC4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Manifest V3"/>
    <img src="https://img.shields.io/badge/Browser-Edge_%7C_Chrome_%7C_Brave-143352?style=for-the-badge&logo=microsoftedge&logoColor=white" alt="Edge Chrome Brave"/>
    <img src="https://img.shields.io/badge/AI_Engine-Gemini_Web_%E2%80%A2_API_%E2%80%A2_AGY_CLI-437CEF?style=for-the-badge&logo=googlegemini&logoColor=white" alt="AI Engine"/>
    <img src="https://img.shields.io/badge/Course_Context-PDF_%E2%80%A2_PPTX_%E2%80%A2_DOCX-3E6FD4?style=for-the-badge&logo=readthedocs&logoColor=white" alt="Course Context"/>
    <img src="https://img.shields.io/badge/Output-Strict_JSON-00A846?style=for-the-badge&logo=json&logoColor=white" alt="Strict JSON"/>
    <img src="https://img.shields.io/badge/Tests-16%2F16_Passing-0C2036?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Unit Tests"/>
  </p>

  <br/>

  <img src="docs/screenshots/hero_showcase.png" alt="Eldiru Qweaz Hero Showcase" width="100%"/>

</div>

---

## 📱 Galeri Tampilan Ekstensi

Seluruh tangkapan layar di bawah ini diambil langsung dari build terbaru **Eldiru Qweaz v1.2.0** dengan antarmuka **KasKu Atmospheric × Royal Cobalt**, bingkai popup *rounded 22px*, serta kapsul status kuis *frosted glass*.

### 1. Popup Kontrol (Ambil, Input & Koneksi AI)

<table>
  <tr>
    <td align="center" width="25%">
      <img src="docs/screenshots/popup-capture.png" alt="Tab Ambil & Mode Simple" width="215"/><br/>
      <b>Tab Ambil &amp; Mode Simple</b><br/>
      <sub>1-Klik <i>Ambil → AI → Isi Auto</i></sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/popup-input.png" alt="Tab Input Auto-Fill" width="215"/><br/>
      <b>Tab Input (Auto-Fill)</b><br/>
      <sub>Parser Strict JSON &amp; lintas halaman</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/popup-ai.png" alt="Tab AI Gemini Web & Konteks" width="215"/><br/>
      <b>Tab AI — Gemini Web</b><br/>
      <sub>3 mode tab + <i>Konteks Materi Course</i></sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/popup-ai-bridge.png" alt="Tab AI AGY CLI Bridge & Model Picker" width="215"/><br/>
      <b>Tab AI — AGY CLI Bridge</b><br/>
      <sub>Live status bar + <i>Model Picker &amp; Reasoning Slider</i></sub>
    </td>
  </tr>
</table>

### 2. Halaman Gabungan (Viewer Soal, Ekspor & Cetak PDF)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/viewer-full.png" alt="Viewer Mode Penuh" width="460"/><br/>
      <b>Viewer Mode Penuh</b><br/>
      <sub>Pratinjau seluruh soal utuh, <b>Jawab AI</b>, ekspor Markdown/TXT, PNG &amp; Simpan PDF</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/viewer-list.png" alt="Viewer Mode Ringkas" width="460"/><br/>
      <b>Viewer Mode Ringkas</b><br/>
      <sub>Daftar padat untuk baca cepat, pencarian real-time &amp; salin cepat per nomor</sub>
    </td>
  </tr>
</table>

<details>
<summary><b>📐 Spesifikasi Sistem Desain &amp; Keamanan (Eldiru × KasKu Atmospheric)</b></summary>
<br/>

| Parameter | Spesifikasi Implementasi | Keterangan |
| :--- | :--- | :--- |
| **Palet Atmosfer Header** | `#2A5BC4 → #3E6FD4 → #6B99F2 → #F9FAFC` | Gradien vertikal *Royal Cobalt* selaras dengan `KasKu Flutter` |
| **Permukaan &amp; Tinta** | Ceramic White `#FFFFFF` · Deep Marine Navy `#143352` | Kontras tinggi dengan multi-layer `copilotCardShadow` |
| **Geometri Shell Popup** | `428 px` lebar · `border-radius: 22px` · scrollbar `6px` | Bingkai popup membulat rapi tanpa scroll horizontal |
| **Status Bar Kuis** | Kapsul *frosted glass* `rgba(255,255,255,0.16)` + `blur(12px)` | Tampil di tab **Ambil** &amp; **Input**, tersembunyi otomatis di tab **AI** |
| **Kontrak Output AI** | *Strict JSON-Only* `{"answers": {"1": "a", ...}}` | Tanpa teks pembuka/penjelasan; siap auto-parse &amp; auto-fill |
| **Batas Keamanan Ujian** | **Hard-stop sebelum `Finish attempt`** | Ekstensi tidak pernah menekan tombol kirim akhir ujian secara otomatis |

</details>

---

## ✨ Fitur Utama

- **Mode Simple (1-Klik: `Ambil → Jawab AI → Isi Auto`)**: Cukup klik **Mulai Mode Simple** pada halaman pengerjaan kuis Eldiru (`attempt.php`) — ekstensi memindai seluruh halaman soal, mengirim ke AI beserta konteks materi, mengekstrak jawaban JSON murni, lalu mengisikan seluruh jawaban lintas halaman (*selalu berhenti aman sebelum tombol Finish attempt*).
- **3 Provider AI Terintegrasi (Tanpa Pihak Ketiga)**:
  - **Gemini Web** (*seperti Coucou Bridge*): memanfaatkan sesi login `gemini.google.com` langsung di browser tanpa API key dan tanpa server lokal, lengkap dengan **3 pilihan posisi tab** (**Tab Sama** di latar jendela yang sama dengan Eldiru, **Tab Fokus**, atau **Popup Mini** minimized), auto-close, dan opsi obrolan baru.
  - **Gemini API Key**: panggilan REST langsung ke Google Gemini (`generateContent`) dengan `responseMimeType: "application/json"` serta dukungan multimodal untuk gambar soal dan lampiran PDF.
  - **AGY CLI + Native Messaging Bridge (Live Stream & Antigravity Model Picker)**: menghubungkan `agy.exe` lewat server loopback lokal (`127.0.0.1:48321`, `--output-format stream-json`) lengkap dengan tombol **Aktifkan / Matikan Bridge** 1-klik, **status bar live di popup** (titik hijau berkedip, **timer detik berjalan**, **PID proses & ID sesi**, log aktivitas real-time), **badge timer di ikon toolbar browser**, serta **pemilih model bergaya Antigravity** (otomatis sinkron dengan akun AGY, dikelompokkan per keluarga model lengkap dengan **slider *Reasoning Effort* beranimasi aurora & bintang ala Codex**).
- **+ Konteks Materi Course (Upload Lokal & Ambil Langsung dari Eldiru)**:
  - **Ambil Langsung dari Eldiru (1-Klik Read-Only):** otomatis mendeteksi course dari halaman quiz Eldiru yang sedang dibuka (breadcrumb, `body.course-<ID>`, `M.cfg.courseId`, sub-section `&section=`, serta fallback navigasi **`Jump to...`** & **`Previous/Next activity`**), memindai daftar materi per pertemuan (`mod/resource`, `mod/folder`, `mod/page`, dan tautan `pluginfile.php`) memakai sesi login browser aktif (*tanpa password / tanpa server tambahan*), lalu menampilkan checklist + kotak pencarian agar Anda tinggal mencentang materi yang ingin dipasang ke konteks.
  - **Eldiru Safety Guards:** 100% *read-only GET* — secara ketat memblokir/melewati seluruh aktivitas pemilihan kelompok (`choicegroup`, `groupselect`, `mod/choice`) dan penugasan (`mod/assign`).
  - **Multi-File & Native Chip:** unggah atau impor berkas `.pdf`, `.ppt`, `.pptx`, `.docx`, `.txt`, `.md`, kode, maupun gambar (hingga **20 MB** langsung terlampir sebagai *native file chip* di Gemini Web, serta diekstrak otomatis termasuk slide notes/SmartArt/gambar slide untuk Gemini API & AGY CLI).
- **Strict JSON-Only Output**: Prompt sistem, format API, dan pascapemrosesan di service worker memaksa AI mengembalikan satu objek JSON murni `{"answers": {...}}` tanpa basa-basi sehingga waktu jawab jauh lebih cepat dan langsung siap diisi.
- **Pemindaian Multi-Halaman & Gambar Offline**: Mengumpulkan seluruh soal pada `attempt.php`, `review.php`, dan `summary.php` (layout 1 soal/halaman, N soal/halaman, hingga `showall=1`), meng-inline gambar soal ke Base64 (hingga 8 MB/gambar), serta mendeteksi navigasi terkunci pada kuis *Sequential*.
- **Viewer Gabungan, Screenshot PNG & Simpan PDF**: Beralih cepat antara mode **Penuh** dan **Ringkas**, pencarian soal real-time, salin per nomor, ekspor **Markdown (+ Prompt AI)** / **Teks Biasa** / **Simpan PDF**, serta **Unduh SS (PNG)** beresolusi DPI tajam dengan pemecahan cerdas di batas antar kartu soal.
- **Aturan Humanize Esai Otomatis**: Jika kuis memiliki soal bertipe `essay`, prompt otomatis menyertakan aturan penulisan natural (bebas em-dash, klise AI, dan pembuka/penutup gaya chatbot).

---

## 🧩 Dukungan Tipe Soal Moodle / Eldiru

| Tipe Soal Moodle | Ekspor Markdown | Format JSON di Mode Input |
| :--- | :--- | :--- |
| Pilihan Ganda (`multichoice`, `calculatedmulti`, `oumultiresponse`) | Teks soal + seluruh opsi &amp; status pilihan | `"1": "a"` atau `["a", "c"]` (multi jawaban) |
| Benar / Salah (`truefalse`) | Teks soal + opsi True/False | `"2": "True"` atau `"False"` |
| Isian Singkat (`shortanswer`) | Teks soal + isian saat ini | `"3": "jawaban singkat"` |
| Numerik &amp; Hitungan (`numerical`, `calculated`, `calculatedsimple`) | Teks soal + pilihan satuan (jika ada) | `"4": "42"` atau `{"value": "42", "unit": "cm"}` |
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

## 🏗️ Arsitektur & Integrasi AI (Zero External Dependencies)

Seluruh ekstensi dibangun dengan **Vanilla JS (ES Modules + Manifest V3)** dan **Node.js 20+ native** tanpa dependensi `npm` eksternal. Pemrosesan soal, penyimpanan sementara (`chrome.storage.local`), dan penyusunan gambar berjalan 100% lokal di browser Anda.

| Provider AI | Mekanisme Koneksi | Keunggulan Utama | Dukungan Konteks Materi |
| :--- | :--- | :--- | :--- |
| **Gemini Web** | Content script on-demand (`gemini-web-bridge.js`) ke `gemini.google.com` | Tanpa API key &amp; tanpa server lokal; 3 mode tab (**Tab Sama**, **Tab Fokus**, **Popup Mini**) | Lampiran file asli (*native chip*) untuk `.pdf`, `.pptx`, `.ppt`, `.docx`, gambar + catatan |
| **Gemini API** | REST langsung ke `generativelanguage.googleapis.com` (`x-goog-api-key`) | Paling cepat &amp; deterministik dengan `responseMimeType: "application/json"` | Multimodal `inlineData` (PDF &amp; gambar) + ekstraksi teks otomatis untuk PPTX/PPT/DOCX |
| **AGY CLI** | Loopback HTTP Bridge (`127.0.0.1:48321`, NDJSON stream-json) + Native Messaging (`com.qweaz.agybridge`) | Model picker otomatis sesuai akun AGY, **slider *Reasoning Effort* ala Codex**, Bridge 1-klik, **live status bar (PID, sesi, timer, log)** &amp; badge toolbar | Ekstraksi teks materi penuh + staging file referensi otomatis via `--add-dir` |

---

## 🗺️ Struktur Direktori

```text
eldiru-qweaz-ai/
├── manifest.json                     # Konfigurasi Manifest V3 (+ nativeMessaging & permissions)
├── background.js                     # Service worker: orchestrator Mode Simple, AI, scan, auto-fill & bridge
├── content.js                        # Content script Eldiru: ekstraksi soal, inline gambar Base64 & auto-fill DOM
├── gemini-web-bridge.js              # Content script on-demand untuk otomasi https://gemini.google.com/*
├── popup.html / popup.css / popup.js # Antarmuka popup (KasKu Atmospheric: tab Ambil, Input, AI + Konteks)
├── viewer.html / viewer.css / viewer.js # Halaman gabungan soal, filter, ekspor 3 format, Jawab AI & stitching PNG
├── lib/
│   ├── parser-utils.js               # Parser 13 tipe soal Moodle, sanitasi XSS, formatter & auto-fill DOM
│   └── ai-client.js                  # Klien Gemini Web/API/AGY CLI, ekstraktor ZIP PPTX/DOCX/PPT & konteks
├── bridge/
│   ├── agy-bridge.mjs                # Server HTTP loopback lokal (127.0.0.1:48321) untuk AGY CLI
│   ├── native-host.mjs / .cmd        # Native Messaging Host untuk tombol Aktifkan / Matikan Bridge
│   ├── install-native-host.cmd       # Skrip registrasi 1× Native Messaging Host (Edge / Chrome / Brave)
│   └── start-agy-bridge.cmd          # Launcher manual AGY CLI Bridge
├── icons/
│   ├── logo-eldiru.svg               # Master vektor logo Eldiru Royal Cobalt
│   └── icon16.png / icon48.png / icon128.png # Ikon ekstensi tajam multi-resolusi
├── docs/
│   └── screenshots/                  # Hero showcase + 6 tangkapan layar antarmuka Retina
└── tests/
    └── test-parser.mjs               # 16 unit test (parser, auto-fill, Eldiru course picker + guards, AI client, DOM ID)
```

---

## ⚡ Quick Start, Instalasi & Pengujian

```bash
# 1. Kloning repositori (atau unduh ZIP via tombol Code -> Download ZIP)
git clone https://github.com/iqsanazhr/eldiru-qweaz-ai.git
cd eldiru-qweaz-ai

# 2. Jalankan seluruh unit test (Node.js 20+, tanpa perlu npm install)
node --test tests/test-parser.mjs

# 3. (Opsional — khusus provider AGY CLI) Daftarkan Native Messaging Host sekali saja
#    agar tombol "Aktifkan Bridge" di popup bisa menyalakan/mematikan bridge 1-klik:
bridge\install-native-host.cmd
```

### Memasang Ekstensi di Browser (Load Unpacked)

1. Buka halaman ekstensi browser Anda: **`edge://extensions`** (Microsoft Edge), **`chrome://extensions`** (Google Chrome), atau **`brave://extensions`** (Brave).
2. Aktifkan sakelar **Developer mode** (*Mode pengembang*).
3. Klik **Load unpacked** (*Muat yang belum dibuka*) lalu pilih folder `eldiru-qweaz-ai` yang berisi `manifest.json`.
4. Pin ikon **Eldiru Qweaz** di toolbar browser, buka halaman kuis Eldiru (`attempt.php` / `review.php` / `summary.php`), lalu klik **Mulai Mode Simple** atau sesuaikan provider di tab **AI**.

---

## 🛠️ Cara Pasang & Aktivasi AGY CLI (Opsional)

Gunakan mode **AGY CLI** bila Anda ingin proses menjawab **100% di latar belakang tanpa membuka tab/popup Gemini Web**, lengkap dengan **live status bar** (PID, sesi, timer detik, log real-time) dan **Model Picker otomatis sesuai akun AGY** beserta slider *Reasoning Effort* ala Codex.

### 1. Prasyarat
- **Node.js 20+** terpasang di komputer (`node -v`).
- **Antigravity CLI (`agy.exe`)** sudah terpasang (biasanya berada di `%LOCALAPPDATA%\agy\bin\agy.exe`) dan masuk ke `PATH`.
- Ekstensi **Eldiru Qweaz** sudah terpasang di browser (*Load unpacked*).

### 2. Verifikasi & Login Akun AGY CLI
Buka terminal (PowerShell / Command Prompt) lalu jalankan:

```powershell
# Pastikan perintah agy dikenali & Node.js 20+ tersedia
node -v
agy --help

# Login ke akun Antigravity Anda (cukup sekali)
agy login

# Cek daftar model yang tersedia di akun Anda
agy models
```

> Jika perintah `agy` belum ditemukan di `PATH`, jalankan `agy install` dari folder instalasinya atau tambahkan `%LOCALAPPDATA%\agy\bin` ke **Environment Variables → Path** Windows, lalu buka ulang terminal.

### 3. Hubungkan ke Ekstensi (1-Klik Native Messaging)
Jalankan skrip registrasi **sekali saja** dari dalam folder repositori:

```powershell
bridge\install-native-host.cmd
```

Skrip ini otomatis mendaftarkan `com.qweaz.agybridge` ke Registry Windows (Microsoft Edge, Google Chrome, dan Brave) agar tombol **Aktifkan Bridge** / **Matikan Bridge** dapat berjalan langsung dari popup ekstensi. *(Masukkan **Extension ID** Anda dari `edge://extensions` bila diminta.)*

### 4. Mulai Menggunakan AGY CLI di Popup
1. Klik **Reload (↻)** pada kartu **Eldiru Qweaz** di `edge://extensions`.
2. Buka popup → tab **AI** → pilih **AGY CLI**.
3. Klik **Aktifkan Bridge** — status berubah menjadi **`Bridge: Aktif`** dan daftar model akun Anda otomatis terisi ke **Model Picker**.
4. Pilih keluarga model (misal *Gemini 4 Neon*, *Gemini 4 Carbon*, *Claude Sonnet*) lalu geser **Reasoning Effort** (*Low / Medium / High / XHigh*).
5. Klik **Jawab Soal** (atau **Mulai Mode Simple** di tab **Ambil**).

<details>
<summary><b>⚙️ Opsi Alternatif: Jalankan Bridge AGY CLI Secara Manual</b></summary>
<br/>

Jika tidak ingin mendaftarkan Native Messaging Host, jalankan server loopback (`http://127.0.0.1:48321`) secara manual kapan pun Anda memakai mode **AGY CLI**:

```powershell
bridge\start-agy-bridge.cmd
# atau langsung dengan Node.js:
node bridge\agy-bridge.mjs
```

Biarkan jendela terminal terbuka selama mengerjakan kuis.

</details>

> **Privasi & Keamanan Ujian:** Seluruh ekstraksi soal, materi course, dan pengisian jawaban berjalan **100% lokal** di browser Anda (kredensial lokal seperti `bridge/com.qweaz.agybridge.json` di-gitignore). Mode Simple maupun Mode Input **tidak pernah menekan tombol *Finish attempt*** secara otomatis, sehingga pemeriksaan dan pengiriman akhir tetap sepenuhnya di tangan Anda. Jika menarik pembaruan baru (`git pull`), cukup klik ikon **Reload (↻)** pada kartu ekstensi di browser.
