/**
 * Pure-JS 16-Bit Grayscale PNG Encoder, RAW R16/R32, Normal/Slope/Water Maps,
 * GIS World Files (.pgw / .prj), and Unreal Engine 5 / Blender Python Scripts
 */
const Encoders = (() => {
  // Precompute IEEE 802.3 CRC32 table
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function adler32(bytes) {
    let a = 1;
    let b = 0;
    const MOD = 65521;
    for (let i = 0; i < bytes.length; i++) {
      a = (a + bytes[i]) % MOD;
      b = (b + a) % MOD;
    }
    return ((b << 16) | a) >>> 0;
  }

  async function zlibCompress(rawBytes) {
    // Use native browser CompressionStream('deflate') (RFC 1950 zlib format)
    if (typeof CompressionStream !== 'undefined') {
      try {
        const cs = new CompressionStream('deflate');
        const writer = cs.writable.getWriter();
        writer.write(rawBytes);
        writer.close();
        const chunks = [];
        const reader = cs.readable.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
        const out = new Uint8Array(totalLen);
        let offset = 0;
        for (const c of chunks) {
          out.set(c, offset);
          offset += c.length;
        }
        return out;
      } catch (e) {
        console.warn('CompressionStream fallback to stored zlib:', e);
      }
    }

    // Fallback: valid uncompressed RFC 1950 zlib stream (stored blocks)
    const maxBlock = 65535;
    const numBlocks = Math.ceil(rawBytes.length / maxBlock) || 1;
    const out = new Uint8Array(2 + rawBytes.length + numBlocks * 5 + 4);
    let pos = 0;
    out[pos++] = 0x78;
    out[pos++] = 0x01;

    for (let off = 0; off < rawBytes.length; off += maxBlock) {
      const len = Math.min(maxBlock, rawBytes.length - off);
      const isFinal = off + len >= rawBytes.length ? 1 : 0;
      const nlen = (~len) & 0xffff;
      out[pos++] = isFinal;
      out[pos++] = len & 0xff;
      out[pos++] = (len >>> 8) & 0xff;
      out[pos++] = nlen & 0xff;
      out[pos++] = (nlen >>> 8) & 0xff;
      out.set(rawBytes.subarray(off, off + len), pos);
      pos += len;
    }

    const checksum = adler32(rawBytes);
    out[pos++] = (checksum >>> 24) & 0xff;
    out[pos++] = (checksum >>> 16) & 0xff;
    out[pos++] = (checksum >>> 8) & 0xff;
    out[pos++] = checksum & 0xff;
    return out;
  }

  function makeChunk(typeStr, data) {
    const chunk = new Uint8Array(12 + data.length);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) chunk[4 + i] = typeStr.charCodeAt(i);
    chunk.set(data, 8);
    const crc = crc32(chunk.subarray(4, 8 + data.length));
    dv.setUint32(8 + data.length, crc, false);
    return chunk;
  }

  /**
   * Encodes a Float32Array elevation grid to a true 16-Bit Grayscale PNG Blob.
   */
  async function encodePNG16(grid, width, height, normMin, normMax) {
    const span = Math.max(1e-6, normMax - normMin);
    const rowBytes = 1 + width * 2;
    const raw = new Uint8Array(rowBytes * height);

    for (let y = 0; y < height; y++) {
      const rowOffset = y * rowBytes;
      raw[rowOffset] = 0; // PNG filter type 0 (None)
      for (let x = 0; x < width; x++) {
        const norm = (grid[y * width + x] - normMin) / span;
        const val = Math.max(0, Math.min(65535, Math.round(norm * 65535)));
        const pxPos = rowOffset + 1 + x * 2;
        raw[pxPos] = (val >>> 8) & 0xff; // Big-endian high byte
        raw[pxPos + 1] = val & 0xff;     // Big-endian low byte
      }
    }

    const compressed = await zlibCompress(raw);

    const ihdr = new Uint8Array(13);
    const idv = new DataView(ihdr.buffer);
    idv.setUint32(0, width, false);
    idv.setUint32(4, height, false);
    ihdr[8] = 16; // 16-bit depth
    ihdr[9] = 0;  // Grayscale
    ihdr[10] = 0; // Deflate
    ihdr[11] = 0; // Filter
    ihdr[12] = 0; // No interlace

    const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const cIHDR = makeChunk('IHDR', ihdr);
    const cIDAT = makeChunk('IDAT', compressed);
    const cIEND = makeChunk('IEND', new Uint8Array(0));

    return new Blob([sig, cIHDR, cIDAT, cIEND], { type: 'image/png' });
  }

  function encodeRAW16(grid, normMin, normMax) {
    const span = Math.max(1e-6, normMax - normMin);
    const out = new Uint16Array(grid.length);
    for (let i = 0; i < grid.length; i++) {
      const norm = (grid[i] - normMin) / span;
      out[i] = Math.max(0, Math.min(65535, Math.round(norm * 65535)));
    }
    return new Blob([out.buffer], { type: 'application/octet-stream' });
  }

  function encodeRAW32(grid) {
    return new Blob([grid.buffer.slice(0)], { type: 'application/octet-stream' });
  }

  function renderPreviewDataURL(grid, width, height, normMin, normMax) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(width, height);
    const span = Math.max(1e-6, normMax - normMin);
    for (let i = 0; i < grid.length; i++) {
      const v = Math.max(0, Math.min(255, Math.round(((grid[i] - normMin) / span) * 255)));
      const p = i * 4;
      imgData.data[p] = v;
      imgData.data[p + 1] = v;
      imgData.data[p + 2] = v;
      imgData.data[p + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  }

  async function encodeNormalMap(grid, width, height, metersPerPx, mode = 'directx') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(width, height);
    const flipY = mode === 'directx' ? -1 : 1;

    for (let y = 0; y < height; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(height - 1, y + 1);
      for (let x = 0; x < width; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(width - 1, x + 1);

        const dzdx = (grid[y * width + xp] - grid[y * width + xm]) / (2.0 * metersPerPx);
        const dzdy = (grid[yp * width + x] - grid[ym * width + x]) / (2.0 * metersPerPx);

        let nx = -dzdx;
        let ny = -dzdy * flipY;
        let nz = 1.0;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;

        const p = (y * width + x) * 4;
        imgData.data[p] = Math.round((nx * 0.5 + 0.5) * 255);
        imgData.data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        imgData.data[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        imgData.data[p + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return new Promise((res) => canvas.toBlob(res, 'image/png'));
  }

  async function encodeSlopeMap(grid, width, height, metersPerPx) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(width, height);

    for (let y = 0; y < height; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(height - 1, y + 1);
      for (let x = 0; x < width; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(width - 1, x + 1);
        const dzdx = (grid[y * width + xp] - grid[y * width + xm]) / (2.0 * metersPerPx);
        const dzdy = (grid[yp * width + x] - grid[ym * width + x]) / (2.0 * metersPerPx);
        const slopeDeg = (Math.atan(Math.hypot(dzdx, dzdy)) * 180.0) / Math.PI;
        const v = Math.max(0, Math.min(255, Math.round((slopeDeg / 90.0) * 255)));
        const p = (y * width + x) * 4;
        imgData.data[p] = v;
        imgData.data[p + 1] = v;
        imgData.data[p + 2] = v;
        imgData.data[p + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return new Promise((res) => canvas.toBlob(res, 'image/png'));
  }

  async function encodeWaterMask(grid, width, height, waterLevel) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(width, height);
    for (let i = 0; i < grid.length; i++) {
      const v = grid[i] <= waterLevel ? 255 : 0;
      const p = i * 4;
      imgData.data[p] = v;
      imgData.data[p + 1] = v;
      imgData.data[p + 2] = v;
      imgData.data[p + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return new Promise((res) => canvas.toBlob(res, 'image/png'));
  }

  function makeWorldFilePGW(bounds) {
    const pxSize = bounds.mercatorMetersPerPx;
    const text = [
      pxSize.toFixed(8),
      '0.00000000',
      '0.00000000',
      (-pxSize).toFixed(8),
      (bounds.xmin + pxSize / 2).toFixed(6),
      (bounds.ymax - pxSize / 2).toFixed(6),
    ].join('\n');
    return new Blob([text], { type: 'text/plain' });
  }

  function makePRJFile() {
    const wkt =
      'PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1]]';
    return new Blob([wkt], { type: 'text/plain' });
  }

  function makeUnrealScript(filename, bounds, normMin, normMax) {
    const zScale = GeoMath.computeUnrealZScale(normMin, normMax);
    const script = `# Unreal Engine 5 Landscape Import Helper
# Generated by Heightmap & Terrain Generator (Rogue Dev Studio)
# Heightmap: ${filename}
# Size: ${bounds.width} x ${bounds.height} px
# Real-world extent: ${(bounds.realWidthMeters / 1000).toFixed(2)} km x ${(bounds.realHeightMeters / 1000).toFixed(2)} km
# Elevation range: ${normMin.toFixed(2)} m to ${normMax.toFixed(2)} m

UE_SCALE_X = ${bounds.ueXYScale.toFixed(4)}
UE_SCALE_Y = ${bounds.ueXYScale.toFixed(4)}
UE_SCALE_Z = ${zScale.toFixed(4)}

print("=== Unreal Engine 5 Landscape Settings ===")
print(f"Import File : ${filename}")
print(f"Scale X / Y : {UE_SCALE_X:.2f}")
print(f"Scale Z     : {UE_SCALE_Z:.2f}")
print("Steps in UE5: Landscape Mode -> Manage -> Import from File -> Select PNG -> Enter Scale X, Y, Z above.")
`;
    return new Blob([script], { type: 'text/x-python' });
  }

  function makeBlenderScript(filename, bounds, normMin, normMax) {
    const spanZ = Math.max(0.1, normMax - normMin);
    const script = `# Blender Terrain Import Script (Real-World Scale in Metres)
# Place this script in the same folder as ${filename} and run inside Blender's Scripting tab.
import bpy, os

HEIGHTMAP_FILE = "${filename}"
REAL_WIDTH_M = ${bounds.realWidthMeters.toFixed(3)}
REAL_HEIGHT_M = ${bounds.realHeightMeters.toFixed(3)}
ELEV_SPAN_M = ${spanZ.toFixed(3)}
RES_X = ${bounds.width}
RES_Y = ${bounds.height}

script_dir = os.path.dirname(bpy.data.filepath) if bpy.data.filepath else os.getcwd()
img_path = os.path.join(script_dir, HEIGHTMAP_FILE)

bpy.ops.mesh.primitive_grid_add(x_subdivisions=min(RES_X - 1, 512), y_subdivisions=min(RES_Y - 1, 512), size=1.0)
obj = bpy.context.active_object
obj.name = "Terrain_Heightmap"
obj.scale = (REAL_WIDTH_M, REAL_HEIGHT_M, 1.0)
bpy.ops.object.transform_apply(scale=True)

tex = bpy.data.textures.new("HeightmapTex", type='IMAGE')
if os.path.exists(img_path):
    img = bpy.data.images.load(img_path)
    img.colorspace_settings.name = 'Non-Color'
    tex.image = img

mod = obj.modifiers.new(name="Displace", type='DISPLACE')
mod.texture = tex
mod.texture_coords = 'UV'
mod.mid_level = 0.0
mod.strength = ELEV_SPAN_M

bpy.ops.object.shade_smooth()
print("Terrain created:", obj.name, f"{REAL_WIDTH_M:.1f}m x {REAL_HEIGHT_M:.1f}m, Z span {ELEV_SPAN_M:.1f}m")
`;
    return new Blob([script], { type: 'text/x-python' });
  }

  return {
    encodePNG16,
    encodeRAW16,
    encodeRAW32,
    renderPreviewDataURL,
    encodeNormalMap,
    encodeSlopeMap,
    encodeWaterMask,
    makeWorldFilePGW,
    makePRJFile,
    makeUnrealScript,
    makeBlenderScript,
  };
})();
