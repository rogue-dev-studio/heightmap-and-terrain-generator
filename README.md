# Heightmap & Terrain Generator

Aplikasi web statis berbasis browser untuk menghasilkan **heightmap 16/32-bit**, peta tekstur turunan, data georeferencing GIS, serta model **mesh terrain 3D** (`GLB`, `OBJ`, `STL`) siap pakai untuk **Unreal Engine 5**, **Blender**, **Godot**, **Unity**, dan **3D printing**.

Berjalan sepenuhnya di sisi klien (*client-side*) tanpa memerlukan Node.js atau proses *build*.

- **Repositori**: [rogue-dev-studio/heightmap-and-terrain-generator](https://github.com/rogue-dev-studio/heightmap-and-terrain-generator)
- **Live Site (GitHub Pages)**: [rogue-dev-studio.github.io/heightmap-and-terrain-generator](https://rogue-dev-studio.github.io/heightmap-and-terrain-generator/)

## Fitur Utama

1. **Sumber Elevasi Terrarium RGB**:
   - **AWS Terrain Tiles (Mapzen)** (`Z ≤ 15`)
   - **Mapterhorn (Copernicus GLO-30 + Lidar)** (`Z ≤ 16`)
   - Pengambilan tile paralel dengan *bilinear resampling* ke resolusi output pilihan (termasuk preset Unreal Engine seperti `505 × 505`, `1009 × 1009`, `2017 × 2017`, `4033 × 4033`, hingga `8129 × 8129`, serta kelipatan *Power of Two*).
2. **Export Heightmap**:
   - **16-Bit Grayscale PNG** (encoder pure-JS big-endian asli)
   - **16-Bit Unsigned RAW (`.r16`)** & **32-Bit Float RAW (`.r32`)**
   - Mode normalisasi: `Regular` (Min–Max), `Smart` (persentil `0.1%–99.9%`), `Off` (rentang elevasi mentah), dan `Manual` (`Norm From / To`)
   - Pengaturan **Sea Level Shift (m)**, **Water Level (m)**, dan opsi perataan area di bawah batas air (*flatten water*)
3. **Texture & GIS Helpers**:
   - **Albedo / Map Imagery PNG** (Esri World Topo, Esri World Imagery, Esri Shaded Relief, OpenStreetMap, OpenTopoMap, atau Raw Terrarium)
   - **Normal Map PNG** (DirectX untuk Unreal Engine 5 atau OpenGL untuk Blender / Godot / Unity)
   - **Slope Map PNG** & **Water Mask PNG**
   - File georeferencing **`.pgw`** + **`.prj`** (`EPSG:3857` / WGS 84 Pseudo-Mercator)
   - Script Python otomatis untuk import skala dunia nyata di **Unreal Engine 5** (`_unreal.py`) dan **Blender** (`_blender.py`)
4. **3D Preview & Export Model 3D**:
   - Preview interaktif berbasis **Three.js** dengan mode viewport `Map`, `Split`, dan `3D`, kontrol sudut matahari, *wireframe*, serta mode tekstur (`Elevation Tint`, `Map Imagery`, `Greyscale`)
   - Export **GLB (glTF 2.0)** dengan tekstur PNG tertanam dalam satu file, **OBJ + MTL + Texture PNG** (otomatis dibatasi `1024 × 1024` demi stabilitas browser; gunakan GLB atau STL untuk `2048`), dan **Binary STL** (top surface atau *solid watertight* dengan ketebalan alas)
   - Pilihan orientasi **Up Axis** (`Y-Up` / `Z-Up`), **Scale Mode** (`real` dalam meter dunia nyata / `print` dalam mm), dan **Height Exaggeration** (`0.2× – 5.0×`)
5. **Navigasi & Berbagi Parameter**:
   - Pencarian lokasi via **Photon (Komoot)** atau tempel koordinat `lat, lng` langsung di kolom cari maupun di halaman
   - *Quick presets* lokasi populer, tombol *nudge* per ukuran kotak area ekspor, dan sinkronisasi otomatis URL hash

## Publikasi dengan GitHub Pages

Pastikan seluruh isi situs berada langsung di **root** repositori, sejajar dengan `index.html`. Sertakan `.nojekyll`, `.gitattributes`, `.gitignore`, `favicon.svg`, `LICENSE`, serta folder `css/` dan `js/` — jangan menaruhnya di dalam subfolder tambahan.

Di repositori GitHub (`rogue-dev-studio/heightmap-and-terrain-generator`):

1. Buka **Settings → Pages**.
2. Pada bagian **Build and deployment**, pilih **Source: Deploy from a branch**.
3. Atur branch **`main`** dan folder **`/(root)`**, lalu pilih **Save**.
4. Setelah proses deployment selesai, buka [https://rogue-dev-studio.github.io/heightmap-and-terrain-generator/](https://rogue-dev-studio.github.io/heightmap-and-terrain-generator/). Tidak ada proses *build* yang perlu dijalankan.

## Menjalankan Secara Lokal

### Cara 1 — Launcher Python (Direkomendasikan)

- **Windows**: Double-click `start.bat` atau jalankan `python run_local.py`
- **macOS / Linux**: Jalankan `./start.sh` atau `python3 run_local.py`

Server lokal akan berjalan di `http://127.0.0.1:8080/` (port dapat diubah melalui environment variable `PORT`) dan membuka browser secara otomatis.

### Cara 2 — Static HTTP Server Lain

Dari root folder proyek, jalankan salah satu perintah berikut:

```powershell
python -m http.server 8000
```

Atau gunakan **VS Code Live Server** / `npx serve .`, lalu buka `http://localhost:8000/` di browser.

> Membuka `index.html` langsung melalui protokol `file://` tidak disarankan/tidak didukung karena pembatasan CORS browser saat mengambil tile peta/elevasi dan mengekspor canvas.

## Parameter URL Hash & Default

Aplikasi membaca dan menyinkronkan parameter pada fragment URL (`#...`):

| Parameter | Keterangan | Default |
|-----------|------------|---------|
| `lat` | Lintang pusat area ekspor | `28.15919` |
| `lng` | Bujur pusat area ekspor | `86.57227` |
| `z` | Zoom level peta (`0` = otomatis dari `oz`) | `0` |
| `oz` | Output zoom level (`1` – `16`) | `13` |
| `w` | Lebar heightmap dalam piksel (`32` – `8129`) | `505` |
| `h` | Tinggi heightmap dalam piksel (`32` – `8129`) | `505` |
| `mres` | Resolusi grid mesh 3D (`128` – `2048`) | `2048` |
| `scale` | Mode skala model 3D (`real` atau `print`) | `real` |

Contoh hash default (kawasan Himalaya, ~8.5 × 8.5 km pada ~16.9 m/px):

```text
#lat=28.15919&lng=86.57227&z=0&oz=13&w=505&h=505&mres=2048&scale=real
```

## Struktur Proyek

```text
heightmap-and-terrain-generator/
├── .gitattributes
├── .gitignore
├── .nojekyll
├── LICENSE
├── README.md
├── favicon.svg
├── index.html
├── run_local.py
├── start.bat
├── start.sh
├── css/
│   └── style.css
└── js/
    ├── geo.js          # Kalkulasi proyeksi EPSG:3857 & skala Unreal Engine 5
    ├── elevation.js    # Fetcher & decoder Terrarium AWS/Mapterhorn + bilinear resampling
    ├── encoders.js     # Encoder 16-bit PNG pure-JS, RAW, Normal, Slope, PGW/PRJ, script UE5/Blender
    ├── mesh3d.js       # Preview Three.js & exporter GLB, OBJ+MTL, dan Binary STL
    └── app.js          # Controller UI, peta Leaflet, pencarian Photon, dan sinkronisasi URL hash
```

## Sumber Data, Pustaka Pihak Ketiga & Lisensi

- **Data Elevasi**: AWS Terrain Tiles (Mapzen Terrarium) & Mapterhorn (Copernicus GLO-30 + Lidar)
- **Peta Dasar & Pencarian**: Esri ArcGIS World Topo / Imagery / Shaded Relief, OpenStreetMap, OpenTopoMap, dan Photon (Komoot)
- **Pustaka Browser**: [Leaflet](https://leafletjs.com/) dan [Three.js](https://threejs.org/)
- **Lisensi**: [MIT License](LICENSE) — Copyright © 2026 [Rogue Development (Rogue Dev Studio)](https://github.com/rogue-dev-studio)
