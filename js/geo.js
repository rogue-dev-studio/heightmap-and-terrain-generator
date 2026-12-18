/**
 * Web Mercator (EPSG:3857) & Unreal Engine 5 Landscape Scale Math
 */
const GeoMath = (() => {
  const EARTH_RADIUS = 6378137.0;
  const ORIGIN_SHIFT = Math.PI * EARTH_RADIUS; // 20037508.342789244
  const WORLD_METERS = 2.0 * ORIGIN_SHIFT;

  function latLngToMeters(lat, lng) {
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const mx = (lng * ORIGIN_SHIFT) / 180.0;
    let my = Math.log(Math.tan(((90.0 + clampedLat) * Math.PI) / 360.0)) / (Math.PI / 180.0);
    my = (my * ORIGIN_SHIFT) / 180.0;
    return { x: mx, y: my };
  }

  function metersToLatLng(mx, my) {
    const lng = (mx / ORIGIN_SHIFT) * 180.0;
    let lat = (my / ORIGIN_SHIFT) * 180.0;
    lat = (180.0 / Math.PI) * (2.0 * Math.atan(Math.exp((lat * Math.PI) / 180.0)) - Math.PI / 2.0);
    return { lat, lng };
  }

  /**
   * Computes EPSG:3857 bounds, EPSG:4326 corners, ground resolution & UE5 Landscape scale.
   */
  function computeExportBounds(lat, lng, oz, width, height) {
    const center = latLngToMeters(lat, lng);
    const mercatorMetersPerPx = WORLD_METERS / (256 * Math.pow(2, oz));
    const groundMetersPerPx = mercatorMetersPerPx * Math.cos((lat * Math.PI) / 180.0);

    const halfW = (width * mercatorMetersPerPx) / 2.0;
    const halfH = (height * mercatorMetersPerPx) / 2.0;

    const xmin = center.x - halfW;
    const xmax = center.x + halfW;
    const ymin = center.y - halfH;
    const ymax = center.y + halfH;

    const topLeft = metersToLatLng(xmin, ymax);
    const bottomLeft = metersToLatLng(xmin, ymin);
    const bottomRight = metersToLatLng(xmax, ymin);
    const topRight = metersToLatLng(xmax, ymax);

    const realWidthMeters = width * groundMetersPerPx;
    const realHeightMeters = height * groundMetersPerPx;

    // Unreal Engine 5 default landscape vertex spacing = 100 cm (1 m) at scale 100
    const ueXYScale = groundMetersPerPx * 100.0;

    return {
      center,
      oz,
      width,
      height,
      mercatorMetersPerPx,
      groundMetersPerPx,
      realWidthMeters,
      realHeightMeters,
      xmin,
      ymin,
      xmax,
      ymax,
      corners: { topLeft, bottomLeft, bottomRight, topRight },
      ueXYScale,
    };
  }

  /**
   * Unreal Engine Z-scale for a 16-bit heightmap spanning [minZ, maxZ] metres.
   * UE5 maps 0..65535 across -256m..+256m (512m total) at Z Scale = 100.
   */
  function computeUnrealZScale(minElev, maxElev) {
    const span = Math.max(0.01, maxElev - minElev);
    return (span / 512.0) * 100.0;
  }

  function metersToWorldPixel(mx, my, zoom, tileSize) {
    const worldPx = tileSize * Math.pow(2, zoom);
    const px = ((mx + ORIGIN_SHIFT) / WORLD_METERS) * worldPx;
    const py = ((ORIGIN_SHIFT - my) / WORLD_METERS) * worldPx;
    return { px, py };
  }

  return {
    EARTH_RADIUS,
    ORIGIN_SHIFT,
    WORLD_METERS,
    latLngToMeters,
    metersToLatLng,
    computeExportBounds,
    computeUnrealZScale,
    metersToWorldPixel,
  };
})();
