/**
 * Main Application Controller
 * Manages map bounds, elevation sampling, 3D preview, URL hash state, and exports.
 */
(() => {
  const DEFAULTS = {
    lat: 28.15919,
    lng: 86.57227,
    z: 0,
    oz: 13,
    w: 505,
    h: 505,
    mres: 2048,
    scale: 'real',
  };

  const MAP_PROVIDERS = {
    esriTopo: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      albedoUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 17,
      attribution: 'Tiles &copy; Esri',
    },
    esriImagery: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      albedoUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 17,
      attribution: 'Tiles &copy; Esri World Imagery',
    },
    esriRelief: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}',
      albedoUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 13,
      attribution: 'Tiles &copy; Esri Shaded Relief',
    },
    osm: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      albedoUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap contributors',
    },
    openTopo: {
      url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      albedoUrl: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
      maxZoom: 16,
      attribution: '&copy; OpenTopoMap',
    },
    terrarium: {
      url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
      albedoUrl: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
      maxZoom: 15,
      attribution: 'AWS Terrain Tiles (Mapzen)',
    },
  };

  let state = { ...DEFAULTS };
  let map, currentTileLayer, centerMarker, exportRect;
  let lastElevResult = null;
  let lastBounds = null;
  let lastAlbedoCanvas = null;
  let resultCount = 0;

  const el = (id) => document.getElementById(id);

  function parseFiniteFloat(raw, fallback) {
    if (raw === null || raw === '') return fallback;
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  function parseFiniteInt(raw, fallback) {
    if (raw === null || raw === '') return fallback;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  function parseHash() {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return { ...DEFAULTS };
    const params = new URLSearchParams(hash);
    const scale = params.get('scale');
    return {
      lat: Math.max(-85.05, Math.min(85.05, parseFiniteFloat(params.get('lat'), DEFAULTS.lat))),
      lng: Math.max(-180, Math.min(180, parseFiniteFloat(params.get('lng'), DEFAULTS.lng))),
      z: parseFiniteInt(params.get('z'), DEFAULTS.z),
      oz: Math.max(1, Math.min(16, parseFiniteInt(params.get('oz'), DEFAULTS.oz))),
      w: Math.max(32, Math.min(8129, parseFiniteInt(params.get('w'), DEFAULTS.w))),
      h: Math.max(32, Math.min(8129, parseFiniteInt(params.get('h'), DEFAULTS.h))),
      mres: parseFiniteInt(params.get('mres'), DEFAULTS.mres),
      scale: scale === 'real' || scale === 'print' ? scale : DEFAULTS.scale,
    };
  }

  function syncHash() {
    const hash = `lat=${state.lat.toFixed(5)}&lng=${state.lng.toFixed(5)}&z=${state.z}&oz=${state.oz}&w=${state.w}&h=${state.h}&mres=${state.mres}&scale=${state.scale}`;
    history.replaceState(null, '', '#' + hash);
  }

  function syncNormVisibility() {
    el('manualNormRow').classList.toggle('hidden', el('normModeSelect').value !== 'manual');
  }

  function applyStateToInputs() {
    el('latInput').value = state.lat.toFixed(5);
    el('lngInput').value = state.lng.toFixed(5);
    el('ozInput').value = state.oz;
    el('widthInput').value = state.w;
    el('heightInput').value = state.h;
    el('mresSelect').value = String(state.mres);
    el('modelScaleSelect').value = state.scale;
  }

  function initMap() {
    const initialMapZoom = state.z > 0 ? state.z : Math.max(2, state.oz - 2);
    map = L.map('map', { zoomControl: true }).setView([state.lat, state.lng], initialMapZoom);

    setMapProvider('esriTopo');

    centerMarker = L.marker([state.lat, state.lng], { draggable: true }).addTo(map);
    centerMarker.on('drag', (e) => {
      const p = e.target.getLatLng();
      state.lat = p.lat;
      state.lng = p.lng;
      lastElevResult = null;
      lastAlbedoCanvas = null;
      el('latInput').value = state.lat.toFixed(5);
      el('lngInput').value = state.lng.toFixed(5);
      updateExportOverlay();
      syncHash();
    });

    map.on('click', (e) => {
      state.lat = e.latlng.lat;
      state.lng = e.latlng.lng;
      lastElevResult = null;
      lastAlbedoCanvas = null;
      centerMarker.setLatLng([state.lat, state.lng]);
      el('latInput').value = state.lat.toFixed(5);
      el('lngInput').value = state.lng.toFixed(5);
      updateExportOverlay();
      syncHash();
    });

    map.on('zoomend', () => {
      state.z = map.getZoom();
      syncHash();
    });

    updateExportOverlay();
  }

  function setMapProvider(key) {
    const cfg = MAP_PROVIDERS[key] || MAP_PROVIDERS.esriTopo;
    if (currentTileLayer) map.removeLayer(currentTileLayer);
    currentTileLayer = L.tileLayer(cfg.url, {
      maxZoom: cfg.maxZoom,
      attribution: cfg.attribution,
    }).addTo(map);
  }

  function updateExportOverlay() {
    const bounds = GeoMath.computeExportBounds(state.lat, state.lng, state.oz, state.w, state.h);
    lastBounds = bounds;

    const sw = [bounds.corners.bottomLeft.lat, bounds.corners.bottomLeft.lng];
    const ne = [bounds.corners.topRight.lat, bounds.corners.topRight.lng];

    if (!exportRect) {
      exportRect = L.rectangle([sw, ne], {
        color: '#f97316',
        weight: 2,
        fillColor: '#f97316',
        fillOpacity: 0.14,
      }).addTo(map);
    } else {
      exportRect.setBounds([sw, ne]);
    }

    centerMarker.setLatLng([state.lat, state.lng]);

    const kmW = (bounds.realWidthMeters / 1000).toFixed(2);
    const kmH = (bounds.realHeightMeters / 1000).toFixed(2);
    const resM = bounds.groundMetersPerPx.toFixed(1);

    el('areaSummaryPill').textContent = `${kmW} × ${kmH} km — ${resM} m/px`;
    el('boundsInfoCard').innerHTML = `
      <div><strong>Area:</strong> ${kmW} × ${kmH} km (${resM} m/px ground)</div>
      <div><strong>EPSG:3857 px:</strong> ${bounds.mercatorMetersPerPx.toFixed(4)} units/px</div>
      <div><strong>UE5 XY Scale:</strong> ${bounds.ueXYScale.toFixed(2)}</div>
      <div><strong>Extent:</strong> [${bounds.xmin.toFixed(1)}, ${bounds.ymin.toFixed(1)}, ${bounds.xmax.toFixed(1)}, ${bounds.ymax.toFixed(1)}]</div>
      <div><strong>NW Corner:</strong> ${bounds.corners.topLeft.lat.toFixed(5)}, ${bounds.corners.topLeft.lng.toFixed(5)}</div>
      <div><strong>SE Corner:</strong> ${bounds.corners.bottomRight.lat.toFixed(5)}, ${bounds.corners.bottomRight.lng.toFixed(5)}</div>
    `;

    updateMeshStats();
  }

  function updateMeshStats() {
    const mres = parseInt(el('mresSelect').value, 10) || 512;
    const tris = (mres - 1) * (mres - 1) * 2;
    const estMB = ((tris * 50) / (1024 * 1024)).toFixed(1);
    const scaleMode = el('modelScaleSelect').value;
    const printW = el('printWidthInput').value;
    const footprint =
      scaleMode === 'real' && lastBounds
        ? `${(lastBounds.realWidthMeters / 1000).toFixed(2)} × ${(lastBounds.realHeightMeters / 1000).toFixed(2)} km (metres)`
        : `${printW} × ${printW} mm`;
    el('meshStatsHint').textContent = `Target grid: ${mres} × ${mres} (~${tris.toLocaleString()} tris, ~${estMB} MB STL). Footprint: ${footprint}.`;
  }

  function setProgress(pct, text) {
    const wrap = el('progressBarWrap');
    if (pct === null) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    el('progressBar').style.width = `${Math.round(pct * 100)}%`;
    el('progressText').textContent = text || '';
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
  }

  function addResultCard(title, previewUrl, metaLines, files) {
    const list = el('resultsList');
    if (resultCount === 0) list.innerHTML = '';
    resultCount++;
    const badge = el('resultsBadge');
    badge.textContent = String(resultCount);
    badge.classList.remove('hidden');

    const card = document.createElement('div');
    card.className = 'result-card';

    const linksHtml = files
      .map((f) => {
        const url = URL.createObjectURL(f.blob);
        const sizeKB = (f.blob.size / 1024).toFixed(1);
        return `<a class="dl-link" href="${url}" download="${f.name}">⬇ ${f.label} (${sizeKB} KB)</a>`;
      })
      .join('');

    card.innerHTML = `
      <div class="result-card-header">
        <span class="result-card-title">${title}</span>
        <span style="font-size:11px;color:#93a1b7">${new Date().toLocaleTimeString()}</span>
      </div>
      ${previewUrl ? `<img class="result-preview-img" src="${previewUrl}" alt="preview" />` : ''}
      <div class="result-meta">${metaLines.join('<br/>')}</div>
      <div class="result-links">${linksHtml}</div>
    `;

    list.prepend(card);
    switchTab('results');
  }

  async function fetchCurrentElevation() {
    const bounds = GeoMath.computeExportBounds(state.lat, state.lng, state.oz, state.w, state.h);
    lastBounds = bounds;
    setProgress(0.05, 'Fetching elevation tiles...');
    const res = await ElevationEngine.sampleElevationGrid(
      bounds,
      {
        source: el('elevationSourceSelect').value,
        seaLevel: el('seaLevelInput').value,
        waterLevel: el('waterLevelInput').value,
        flattenWater: el('flattenWaterCheck').checked,
      },
      (p, msg) => setProgress(p, msg)
    );
    lastElevResult = res;
    return { res, bounds };
  }

  async function handleGenerateHeightmap() {
    try {
      const { res, bounds } = await fetchCurrentElevation();
      setProgress(0.92, 'Encoding heightmap & helper files...');

      const normMode = el('normModeSelect').value;
      const { normMin, normMax } = ElevationEngine.computeNormRange(
        res.grid,
        res.minZ,
        res.maxZ,
        normMode,
        el('normFromInput').value,
        el('normToInput').value
      );

      const baseName = `heightmap_${state.lat.toFixed(4)}_${state.lng.toFixed(4)}_${state.w}x${state.h}`;
      const fmt = el('outputFormatSelect').value;
      const files = [];

      let mainFileName = `${baseName}.png`;
      if (fmt === 'png16') {
        const pngBlob = await Encoders.encodePNG16(res.grid, res.width, res.height, normMin, normMax);
        files.push({ name: mainFileName, label: '16-Bit PNG', blob: pngBlob });
      } else if (fmt === 'r16') {
        mainFileName = `${baseName}.r16`;
        files.push({ name: mainFileName, label: '16-Bit RAW (.r16)', blob: Encoders.encodeRAW16(res.grid, normMin, normMax) });
      } else {
        mainFileName = `${baseName}.r32`;
        files.push({ name: mainFileName, label: '32-Bit Float RAW (.r32)', blob: Encoders.encodeRAW32(res.grid) });
      }

      // Optional extra maps
      const normalMode = el('normalMapSelect').value;
      if (normalMode !== 'off') {
        const nBlob = await Encoders.encodeNormalMap(res.grid, res.width, res.height, bounds.groundMetersPerPx, normalMode);
        files.push({ name: `${baseName}_normal_${normalMode}.png`, label: `Normal (${normalMode})`, blob: nBlob });
      }

      if (el('exportSlopeCheck').checked) {
        const sBlob = await Encoders.encodeSlopeMap(res.grid, res.width, res.height, bounds.groundMetersPerPx);
        files.push({ name: `${baseName}_slope.png`, label: 'Slope Map', blob: sBlob });
      }

      if (el('exportWaterMaskCheck').checked) {
        const wBlob = await Encoders.encodeWaterMask(res.grid, res.width, res.height, Number(el('waterLevelInput').value) || 0);
        files.push({ name: `${baseName}_watermask.png`, label: 'Water Mask', blob: wBlob });
      }

      if (el('exportAlbedoCheck').checked) {
        const prov = MAP_PROVIDERS[el('mapLayerSelect').value] || MAP_PROVIDERS.esriImagery;
        const canvas = await ElevationEngine.stitchAlbedoCanvas(bounds, prov.albedoUrl, prov.maxZoom, (p, m) => setProgress(p, m));
        lastAlbedoCanvas = canvas;
        const aBlob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        files.push({ name: `${baseName}_albedo.png`, label: 'Albedo PNG', blob: aBlob });
      }

      if (el('exportWorldFileCheck').checked) {
        files.push({ name: `${baseName}.pgw`, label: 'World File (.pgw)', blob: Encoders.makeWorldFilePGW(bounds) });
        files.push({ name: `${baseName}.prj`, label: 'EPSG:3857 (.prj)', blob: Encoders.makePRJFile() });
      }

      if (el('exportScriptsCheck').checked) {
        files.push({ name: `${baseName}_unreal.py`, label: 'UE5 Script (.py)', blob: Encoders.makeUnrealScript(mainFileName, bounds, normMin, normMax) });
        files.push({ name: `${baseName}_blender.py`, label: 'Blender Script (.py)', blob: Encoders.makeBlenderScript(mainFileName, bounds, normMin, normMax) });
      }

      const previewUrl = Encoders.renderPreviewDataURL(res.grid, res.width, res.height, normMin, normMax);
      const ueZ = GeoMath.computeUnrealZScale(normMin, normMax);

      addResultCard(
        `Heightmap (${state.w}×${state.h})`,
        previewUrl,
        [
          `Source: ${res.providerName} (${res.tileCount} tiles @ Z${res.tileZ})`,
          `Elevation: ${res.minZ.toFixed(1)} m to ${res.maxZ.toFixed(1)} m (Norm: ${normMin.toFixed(1)}–${normMax.toFixed(1)} m)`,
          `UE5 Scale: X=${bounds.ueXYScale.toFixed(2)}, Y=${bounds.ueXYScale.toFixed(2)}, Z=${ueZ.toFixed(2)}`,
        ],
        files
      );

      // Auto-refresh 3D view if visible
      if (!el('workspace').classList.contains('view-map')) {
        refresh3DView();
      }
    } catch (err) {
      alert('Export failed: ' + err.message);
      console.error(err);
    } finally {
      setProgress(null);
    }
  }

  async function handleGenerateAlbedo() {
    try {
      const bounds = GeoMath.computeExportBounds(state.lat, state.lng, state.oz, state.w, state.h);
      const provKey = el('mapLayerSelect').value;
      const prov = MAP_PROVIDERS[provKey] || MAP_PROVIDERS.esriImagery;
      const canvas = await ElevationEngine.stitchAlbedoCanvas(bounds, prov.albedoUrl, prov.maxZoom, (p, m) => setProgress(p, m));
      lastAlbedoCanvas = canvas;
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      const previewUrl = canvas.toDataURL('image/png');
      const name = `albedo_${provKey}_${state.lat.toFixed(4)}_${state.lng.toFixed(4)}_${state.w}x${state.h}.png`;
      addResultCard(
        `Albedo Map (${provKey})`,
        previewUrl,
        [`Resolution: ${state.w}×${state.h} px`, `Area: ${(bounds.realWidthMeters / 1000).toFixed(2)} × ${(bounds.realHeightMeters / 1000).toFixed(2)} km`],
        [{ name, label: 'Albedo PNG', blob }]
      );
    } catch (err) {
      alert('Albedo export failed: ' + err.message);
    } finally {
      setProgress(null);
    }
  }

  async function refresh3DView() {
    const container = el('threeContainer');
    const overlay = el('preview3dOverlay');
    try {
      overlay.innerHTML = 'Loading elevation &amp; rendering 3D...';
      overlay.classList.remove('hidden');
      Mesh3DEngine.init(container);
      Mesh3DEngine.resize(container);

    if (!lastElevResult) {
      await fetchCurrentElevation();
      setProgress(null);
    }

    const texMode = el('texture3dMode').value;
    if (texMode === 'imagery' && !lastAlbedoCanvas && lastBounds) {
      const prov = MAP_PROVIDERS[el('mapLayerSelect').value] || MAP_PROVIDERS.esriImagery;
      lastAlbedoCanvas = await ElevationEngine.stitchAlbedoCanvas(lastBounds, prov.albedoUrl, prov.maxZoom, (p, m) => setProgress(p, m));
      setProgress(null);
    }

    Mesh3DEngine.updatePreview(lastElevResult, lastBounds, {
      exaggeration: el('heightExagInput').value,
      wireframe: el('wireframe3d').checked,
      textureMode: texMode,
      albedoCanvas: lastAlbedoCanvas,
    });
      overlay.classList.add('hidden');
    } catch (err) {
      console.error('3D Preview Error:', err);
      overlay.textContent = 'Failed to load 3D preview: ' + err.message;
      overlay.classList.remove('hidden');
    }
  }

  async function handleExport3D() {
    try {
      if (!lastElevResult) {
        await fetchCurrentElevation();
      }

      const fmt = el('modelFormatSelect').value;
      const texChoice = el('modelTextureSelect').value;
      const upAxis = el('modelUpAxisSelect').value;
      const mres = parseInt(el('mresSelect').value, 10) || 512;
      const scale = el('modelScaleSelect').value;

      let textureBlob = null;
      if (fmt !== 'stl' && texChoice !== 'none') {
        if (texChoice === 'imagery') {
          if (!lastAlbedoCanvas) {
            const prov = MAP_PROVIDERS[el('mapLayerSelect').value] || MAP_PROVIDERS.esriImagery;
            lastAlbedoCanvas = await ElevationEngine.stitchAlbedoCanvas(lastBounds, prov.albedoUrl, prov.maxZoom, (p, m) => setProgress(p, m));
          }
          textureBlob = await new Promise((r) => lastAlbedoCanvas.toBlob(r, 'image/png'));
        } else if (texChoice === 'elevation') {
          const tintCanvas = Mesh3DEngine.renderElevationTextureCanvas(lastElevResult);
          textureBlob = await new Promise((r) => tintCanvas.toBlob(r, 'image/png'));
        }
      }

      setProgress(0.88, `Building ${fmt.toUpperCase()} 3D mesh...`);
      await new Promise((r) => setTimeout(r, 30));

      const baseName = `terrain_${state.lat.toFixed(4)}_${state.lng.toFixed(4)}_${mres}_${scale}`;
      const mtlFileName = textureBlob ? `${baseName}.mtl` : null;
      const texFileName = textureBlob ? `${baseName}_tex.png` : null;

      const opts = {
        format: fmt,
        mres,
        scale,
        upAxis,
        shape: el('modelShapeSelect').value,
        printWidth: el('printWidthInput').value,
        baseThickness: el('baseThicknessInput').value,
        exaggeration: el('heightExagInput').value,
        textureBlob,
        mtlFileName,
        texFileName,
      };

      const files = [];
      let result;
      if (fmt === 'glb') {
        result = await Mesh3DEngine.exportGLB(lastElevResult, lastBounds, opts);
        files.push({ name: `${baseName}.glb`, label: 'Download .GLB (Mesh+Texture)', blob: result.blob });
      } else if (fmt === 'obj') {
        result = Mesh3DEngine.exportOBJ(lastElevResult, lastBounds, opts);
        files.push({ name: `${baseName}.obj`, label: 'Download .OBJ', blob: result.blob });
        if (result.mtlBlob) files.push({ name: mtlFileName, label: 'Material (.MTL)', blob: result.mtlBlob });
        if (textureBlob) files.push({ name: texFileName, label: 'Texture (.PNG)', blob: textureBlob });
      } else {
        result = Mesh3DEngine.exportSTL(lastElevResult, lastBounds, opts);
        files.push({ name: `${baseName}.stl`, label: 'Download .STL', blob: result.blob });
      }

      const meta = [
        `Triangles: ${result.triangles.toLocaleString()} (${result.gridW}×${result.gridH})`,
        `Up Axis: ${upAxis === 'zup' ? 'Z-Up' : 'Y-Up'} | Scale: ${opts.scale === 'real' ? 'Real-world metres' : opts.printWidth + ' mm print'}`,
        `Texture: ${fmt === 'stl' ? 'N/A (STL)' : texChoice}`,
      ];
      if (result.cappedFrom) {
        meta.push(`Note: OBJ export is capped at 1024×1024 for browser stability (use GLB or STL for 2048).`);
      }

      addResultCard(`3D Model (${fmt.toUpperCase()} • ${result.gridW}×${result.gridH})`, null, meta, files);
    } catch (err) {
      alert('3D export failed: ' + err.message);
      console.error(err);
    } finally {
      setProgress(null);
    }
  }

  async function handleSearch() {
    const q = el('placeSearch').value.trim();
    const dropdown = el('searchResults');
    if (!q) return;

    // Direct lat, lng paste support
    const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      state.lat = parseFloat(coordMatch[1]);
      state.lng = parseFloat(coordMatch[2]);
      lastElevResult = null;
      lastAlbedoCanvas = null;
      applyStateToInputs();
      map.setView([state.lat, state.lng], Math.max(map.getZoom(), 11));
      updateExportOverlay();
      syncHash();
      dropdown.classList.add('hidden');
      return;
    }

    try {
      const resp = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6`);
      const data = await resp.json();
      dropdown.innerHTML = '';
      if (!data.features || !data.features.length) {
        dropdown.innerHTML = '<div class="search-item">No places found</div>';
      } else {
        data.features.forEach((f) => {
          const [lng, lat] = f.geometry.coordinates;
          const p = f.properties;
          const label = [p.name, p.city || p.state, p.country].filter(Boolean).join(', ');
          const item = document.createElement('div');
          item.className = 'search-item';
          item.textContent = label || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          item.onclick = () => {
            state.lat = lat;
            state.lng = lng;
            lastElevResult = null;
            lastAlbedoCanvas = null;
            applyStateToInputs();
            map.setView([lat, lng], 11);
            updateExportOverlay();
            syncHash();
            dropdown.classList.add('hidden');
          };
          dropdown.appendChild(item);
        });
      }
      dropdown.classList.remove('hidden');
    } catch (err) {
      console.warn('Photon search error:', err);
    }
  }

  function bindEvents() {
    // Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // View mode switcher
    document.querySelectorAll('.view-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.view;
        document.querySelectorAll('.view-btn').forEach((b) => b.classList.toggle('active', b === btn));
        const ws = el('workspace');
        ws.className = `workspace view-${mode}`;
        setTimeout(() => {
          map.invalidateSize();
          if (mode !== 'map') {
            refresh3DView();
          }
        }, 60);
      });
    });

    // Inputs -> State
    const onAreaInput = () => {
      state.lat = parseFloat(el('latInput').value) || 0;
      state.lng = parseFloat(el('lngInput').value) || 0;
      state.oz = Math.max(1, Math.min(16, parseInt(el('ozInput').value, 10) || 13));
      state.w = Math.max(32, Math.min(8129, parseInt(el('widthInput').value, 10) || 505));
      state.h = Math.max(32, Math.min(8129, parseInt(el('heightInput').value, 10) || 505));
      lastElevResult = null;
      lastAlbedoCanvas = null;
      updateExportOverlay();
      syncHash();
    };

    ['latInput', 'lngInput', 'ozInput', 'widthInput', 'heightInput'].forEach((id) => {
      el(id).addEventListener('change', onAreaInput);
    });

    el('sizePresetSelect').addEventListener('change', (e) => {
      const val = parseInt(e.target.value, 10);
      if (val) {
        el('widthInput').value = val;
        el('heightInput').value = val;
        onAreaInput();
      }
    });

    el('mapLayerSelect').addEventListener('change', (e) => {
      setMapProvider(e.target.value);
      lastAlbedoCanvas = null;
    });

    ['elevationSourceSelect', 'seaLevelInput', 'waterLevelInput', 'flattenWaterCheck'].forEach((id) => {
      el(id).addEventListener('change', () => {
        lastElevResult = null;
      });
    });

    el('normModeSelect').addEventListener('change', syncNormVisibility);

    el('mresSelect').addEventListener('change', (e) => {
      state.mres = parseInt(e.target.value, 10);
      updateMeshStats();
      syncHash();
    });

    el('modelScaleSelect').addEventListener('change', (e) => {
      state.scale = e.target.value;
      updateMeshStats();
      syncHash();
    });

    el('printWidthInput').addEventListener('input', updateMeshStats);

    el('heightExagInput').addEventListener('input', (e) => {
      el('exagVal').textContent = `${parseFloat(e.target.value).toFixed(1)}×`;
      if (lastElevResult && !el('workspace').classList.contains('view-map')) {
        refresh3DView();
      }
    });

    // Nudge buttons (move box by 1 full width/height step)
    document.querySelectorAll('.nudge-btn[data-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!lastBounds) return;
        const stepX = lastBounds.xmax - lastBounds.xmin;
        const stepY = lastBounds.ymax - lastBounds.ymin;
        let mx = lastBounds.center.x;
        let my = lastBounds.center.y;
        const dir = btn.dataset.dir;
        if (dir === 'n') my += stepY;
        if (dir === 's') my -= stepY;
        if (dir === 'e') mx += stepX;
        if (dir === 'w') mx -= stepX;
        const ll = GeoMath.metersToLatLng(mx, my);
        state.lat = ll.lat;
        state.lng = ll.lng;
        lastElevResult = null;
        lastAlbedoCanvas = null;
        applyStateToInputs();
        map.panTo([state.lat, state.lng]);
        updateExportOverlay();
        syncHash();
      });
    });

    el('centerMapBtn').addEventListener('click', () => {
      if (exportRect) map.fitBounds(exportRect.getBounds().pad(0.4));
    });

    // Quick location chips
    document.querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.lat = parseFloat(chip.dataset.lat);
        state.lng = parseFloat(chip.dataset.lng);
        state.oz = parseInt(chip.dataset.oz, 10);
        lastElevResult = null;
        lastAlbedoCanvas = null;
        applyStateToInputs();
        map.setView([state.lat, state.lng], Math.max(10, state.oz - 2));
        updateExportOverlay();
        syncHash();
      });
    });

    // Actions
    el('generateHeightmapBtn').addEventListener('click', handleGenerateHeightmap);
    el('generateAlbedoBtn').addEventListener('click', handleGenerateAlbedo);
    el('export3dBtn').addEventListener('click', handleExport3D);

    el('open3dPreviewBtn').addEventListener('click', () => {
      document.querySelector('.view-btn[data-view="split"]').click();
      refresh3DView();
    });

    el('refresh3dBtn').addEventListener('click', refresh3DView);
    el('resetCam3dBtn').addEventListener('click', () => Mesh3DEngine.resetCamera());
    el('wireframe3d').addEventListener('change', (e) => Mesh3DEngine.setWireframe(e.target.checked));
    el('sunAngle3d').addEventListener('input', (e) => Mesh3DEngine.setSunElevation(parseFloat(e.target.value)));
    el('texture3dMode').addEventListener('change', () => {
      if (lastElevResult) refresh3DView();
    });

    // Search
    el('searchBtn').addEventListener('click', handleSearch);
    el('placeSearch').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleSearch();
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-box')) el('searchResults').classList.add('hidden');
    });

    // Copy Link & Reset
    el('copyLinkBtn').addEventListener('click', () => {
      syncHash();
      navigator.clipboard?.writeText(window.location.href)?.catch(() => {});
      el('copyLinkBtn').textContent = 'Copied!';
      setTimeout(() => (el('copyLinkBtn').textContent = 'Copy Link'), 1400);
    });

    el('resetBtn').addEventListener('click', () => {
      state = { ...DEFAULTS };
      lastElevResult = null;
      lastAlbedoCanvas = null;
      applyStateToInputs();
      map.setView([state.lat, state.lng], 11);
      updateExportOverlay();
      syncHash();
    });

    // Paste lat,lng anywhere on page
    document.addEventListener('paste', (e) => {
      if (document.activeElement.tagName === 'INPUT') return;
      const text = (e.clipboardData || window.clipboardData).getData('text').trim();
      const m = text.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
      if (m) {
        state.lat = parseFloat(m[1]);
        state.lng = parseFloat(m[2]);
        lastElevResult = null;
        lastAlbedoCanvas = null;
        applyStateToInputs();
        map.setView([state.lat, state.lng], 11);
        updateExportOverlay();
        syncHash();
      }
    });
  }

  // Boot
  state = parseHash();
  applyStateToInputs();
  syncNormVisibility();
  initMap();
  bindEvents();
  syncHash();
})();
