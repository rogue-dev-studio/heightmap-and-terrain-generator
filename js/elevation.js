/**
 * Terrarium Elevation Tile Fetcher, Bilinear Resampler & Processing
 * Supports AWS Terrain Tiles (Mapzen) & Mapterhorn (Copernicus 30m + Lidar)
 */
const ElevationEngine = (() => {
  const tileCache = new Map();

  const PROVIDERS = {
    aws: {
      name: 'AWS Terrain Tiles (Mapzen)',
      tileSize: 256,
      maxZoom: 15,
      url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
      zoomForOutput: (oz) => Math.max(0, Math.min(15, Math.round(oz))),
    },
    mapterhorn: {
      name: 'Mapterhorn (Copernicus + Lidar)',
      tileSize: 512,
      maxZoom: 16,
      url: (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`,
      // 512px tiles at z match 256px tiles at z+1
      zoomForOutput: (oz) => Math.max(0, Math.min(16, Math.round(oz - 1))),
    },
  };

  function loadImageCORS(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load tile: ${url}`));
      img.src = url;
    });
  }

  async function fetchElevationTile(providerKey, z, x, y) {
    const provider = PROVIDERS[providerKey] || PROVIDERS.aws;
    const maxTiles = Math.pow(2, z);
    const wrappedX = ((x % maxTiles) + maxTiles) % maxTiles;
    const clampedY = Math.max(0, Math.min(maxTiles - 1, y));
    const cacheKey = `${providerKey}:${z}:${wrappedX}:${clampedY}`;

    if (tileCache.has(cacheKey)) {
      return tileCache.get(cacheKey);
    }

    const url = provider.url(z, wrappedX, clampedY);
    const ts = provider.tileSize;
    const elev = new Float32Array(ts * ts);

    try {
      const img = await loadImageCORS(url);
      const canvas = document.createElement('canvas');
      canvas.width = ts;
      canvas.height = ts;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, ts, ts);
      const rgba = ctx.getImageData(0, 0, ts, ts).data;

      // Terrarium encoding: elevation (m) = (R * 256 + G + B / 256) - 32768
      for (let i = 0, p = 0; i < elev.length; i++, p += 4) {
        elev[i] = rgba[p] * 256.0 + rgba[p + 1] + rgba[p + 2] / 256.0 - 32768.0;
      }
    } catch (err) {
      console.warn(err.message);
      elev.fill(0);
    }

    tileCache.set(cacheKey, elev);
    return elev;
  }

  /**
   * Fetches all intersecting Terrarium tiles and bilinearly resamples to width × height.
   */
  async function sampleElevationGrid(bounds, options, onProgress) {
    const providerKey = options.source || 'aws';
    const provider = PROVIDERS[providerKey] || PROVIDERS.aws;
    const tileZ = provider.zoomForOutput(bounds.oz);
    const ts = provider.tileSize;

    const tlPx = GeoMath.metersToWorldPixel(bounds.xmin, bounds.ymax, tileZ, ts);
    const brPx = GeoMath.metersToWorldPixel(bounds.xmax, bounds.ymin, tileZ, ts);

    const minTx = Math.floor(tlPx.px / ts);
    const maxTx = Math.floor(brPx.px / ts);
    const minTy = Math.floor(tlPx.py / ts);
    const maxTy = Math.floor(brPx.py / ts);

    const coords = [];
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        coords.push({ tx, ty });
      }
    }

    const tileMap = new Map();
    let done = 0;
    const concurrency = 6;
    let idx = 0;

    async function worker() {
      while (idx < coords.length) {
        const current = coords[idx++];
        const data = await fetchElevationTile(providerKey, tileZ, current.tx, current.ty);
        tileMap.set(`${current.tx},${current.ty}`, data);
        done++;
        if (onProgress) {
          onProgress(done / coords.length, `Fetched elevation tile ${done}/${coords.length} (${providerKey.toUpperCase()} Z${tileZ})`);
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, coords.length) }, worker));

    const w = bounds.width;
    const h = bounds.height;
    const grid = new Float32Array(w * h);
    const seaShift = Number(options.seaLevel) || 0;
    const waterLevel = Number(options.waterLevel) || 0;
    const flattenWater = Boolean(options.flattenWater);

    function sampleRaw(worldPxX, worldPxY) {
      const tx = Math.floor(worldPxX / ts);
      const ty = Math.floor(worldPxY / ts);
      const lx = Math.max(0, Math.min(ts - 1, Math.floor(worldPxX - tx * ts)));
      const ly = Math.max(0, Math.min(ts - 1, Math.floor(worldPxY - ty * ts)));
      const tile = tileMap.get(`${tx},${ty}`);
      if (!tile) return 0;
      return tile[ly * ts + lx];
    }

    const spanX = brPx.px - tlPx.px;
    const spanY = brPx.py - tlPx.py;

    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let y = 0; y < h; y++) {
      const fy = h > 1 ? y / (h - 1) : 0;
      const wy = tlPx.py + fy * spanY;
      const y0 = Math.floor(wy);
      const dy = wy - y0;

      for (let x = 0; x < w; x++) {
        const fx = w > 1 ? x / (w - 1) : 0;
        const wx = tlPx.px + fx * spanX;
        const x0 = Math.floor(wx);
        const dx = wx - x0;

        // Bilinear interpolation
        const v00 = sampleRaw(x0, y0);
        const v10 = sampleRaw(x0 + 1, y0);
        const v01 = sampleRaw(x0, y0 + 1);
        const v11 = sampleRaw(x0 + 1, y0 + 1);

        let elev =
          v00 * (1 - dx) * (1 - dy) +
          v10 * dx * (1 - dy) +
          v01 * (1 - dx) * dy +
          v11 * dx * dy;

        elev -= seaShift;
        if (flattenWater && elev < waterLevel) {
          elev = waterLevel;
        }

        grid[y * w + x] = elev;
        if (elev < minZ) minZ = elev;
        if (elev > maxZ) maxZ = elev;
      }
    }

    return {
      grid,
      width: w,
      height: h,
      minZ,
      maxZ,
      tileCount: coords.length,
      tileZ,
      providerName: provider.name,
    };
  }

  /**
   * Computes normalization [normMin, normMax] based on mode.
   */
  function computeNormRange(grid, minZ, maxZ, mode, manualFrom, manualTo) {
    if (mode === 'off') {
      // Standard raw mapping: -1000m .. 9000m or min(0, minZ) .. max(8850, maxZ)
      return { normMin: Math.min(0, Math.floor(minZ)), normMax: Math.max(8850, Math.ceil(maxZ)) };
    }
    if (mode === 'manual') {
      const lo = Number(manualFrom);
      const hi = Number(manualTo);
      return { normMin: lo, normMax: hi > lo ? hi : lo + 1 };
    }
    if (mode === 'smart') {
      // Sample up to 65536 points for fast 0.1% - 99.9% percentile
      const step = Math.max(1, Math.floor(grid.length / 65536));
      const samples = [];
      for (let i = 0; i < grid.length; i += step) samples.push(grid[i]);
      samples.sort((a, b) => a - b);
      const pLow = samples[Math.floor(samples.length * 0.001)] ?? minZ;
      const pHigh = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.999))] ?? maxZ;
      return { normMin: pLow, normMax: pHigh > pLow ? pHigh : pLow + 1 };
    }
    // regular
    return { normMin: minZ, normMax: maxZ > minZ ? maxZ : minZ + 1 };
  }

  /**
   * Stitches map imagery tiles (Albedo) for the exact export bounds.
   */
  async function stitchAlbedoCanvas(bounds, tileUrlTemplate, maxTileZoom, onProgress) {
    const ts = 256;
    const tileZ = Math.max(0, Math.min(maxTileZoom || 17, Math.round(bounds.oz)));
    const tlPx = GeoMath.metersToWorldPixel(bounds.xmin, bounds.ymax, tileZ, ts);
    const brPx = GeoMath.metersToWorldPixel(bounds.xmax, bounds.ymin, tileZ, ts);

    const minTx = Math.floor(tlPx.px / ts);
    const maxTx = Math.floor(brPx.px / ts);
    const minTy = Math.floor(tlPx.py / ts);
    const maxTy = Math.floor(brPx.py / ts);

    const mosaicW = (maxTx - minTx + 1) * ts;
    const mosaicH = (maxTy - minTy + 1) * ts;
    const mosaic = document.createElement('canvas');
    mosaic.width = mosaicW;
    mosaic.height = mosaicH;
    const mctx = mosaic.getContext('2d');

    const coords = [];
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        coords.push({ tx, ty });
      }
    }

    let done = 0;
    const maxTiles = Math.pow(2, tileZ);

    await Promise.all(
      coords.map(async ({ tx, ty }) => {
        const wx = ((tx % maxTiles) + maxTiles) % maxTiles;
        const wy = Math.max(0, Math.min(maxTiles - 1, ty));
        const url = tileUrlTemplate
          .replace('{z}', tileZ)
          .replace('{x}', wx)
          .replace('{y}', wy)
          .replace('{s}', 'a');
        try {
          const img = await loadImageCORS(url);
          mctx.drawImage(img, (tx - minTx) * ts, (ty - minTy) * ts, ts, ts);
        } catch (err) {
          console.warn('Albedo tile skipped:', url);
        }
        done++;
        if (onProgress) onProgress(done / coords.length, `Stitching albedo tile ${done}/${coords.length}`);
      })
    );

    const out = document.createElement('canvas');
    out.width = bounds.width;
    out.height = bounds.height;
    const octx = out.getContext('2d');

    const sx = tlPx.px - minTx * ts;
    const sy = tlPx.py - minTy * ts;
    const sw = brPx.px - tlPx.px;
    const sh = brPx.py - tlPx.py;

    octx.drawImage(mosaic, sx, sy, sw, sh, 0, 0, bounds.width, bounds.height);
    return out;
  }

  return {
    PROVIDERS,
    sampleElevationGrid,
    computeNormRange,
    stitchAlbedoCanvas,
  };
})();
