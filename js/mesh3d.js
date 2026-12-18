/**
 * Three.js Interactive 3D Terrain Preview + Binary STL, Chunked OBJ+MTL+Texture, and GLB Exporter
 * Compatible with Three.js r145 UMD (no bundler required).
 */
const Mesh3DEngine = (() => {
  let scene, camera, renderer, controls, terrainMesh, dirLight, resizeObserver;
  let initialized = false;
  let fallbackOrbit = null;

  function setupFallbackOrbit(domElement) {
    let isDragging = false;
    let prevX = 0, prevY = 0;
    let theta = Math.PI / 4, phi = Math.PI / 3, radius = 230;
    const target = new THREE.Vector3(0, 10, 0);

    function updateCam() {
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.cos(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.sin(theta)
      );
      camera.lookAt(target);
    }

    domElement.addEventListener('mousedown', (e) => {
      isDragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
    });
    window.addEventListener('mouseup', () => { isDragging = false; });
    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      theta -= (e.clientX - prevX) * 0.008;
      phi = Math.max(0.1, Math.min(Math.PI / 2 - 0.05, phi - (e.clientY - prevY) * 0.008));
      prevX = e.clientX;
      prevY = e.clientY;
      updateCam();
    });
    domElement.addEventListener('wheel', (e) => {
      e.preventDefault();
      radius = Math.max(40, Math.min(800, radius + e.deltaY * 0.25));
      updateCam();
    }, { passive: false });

    updateCam();
    return {
      target,
      update: updateCam,
      reset: () => {
        theta = Math.PI / 4;
        phi = Math.PI / 3;
        radius = 230;
        target.set(0, 10, 0);
        updateCam();
      },
    };
  }

  function init(container) {
    if (initialized) return;
    if (typeof THREE === 'undefined') {
      throw new Error('Failed to load Three.js. Check your internet connection for CDN access.');
    }

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f17);

    const w = container.clientWidth || 640;
    const h = container.clientHeight || 480;
    camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 5000);
    camera.position.set(160, 130, 160);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    if (typeof THREE.OrbitControls === 'function') {
      controls = new THREE.OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.target.set(0, 10, 0);
    } else {
      fallbackOrbit = setupFallbackOrbit(renderer.domElement);
    }

    const ambient = new THREE.AmbientLight(0x94a3b8, 0.55);
    scene.add(ambient);

    dirLight = new THREE.DirectionalLight(0xffffff, 1.35);
    dirLight.position.set(120, 180, 90);
    scene.add(dirLight);

    const gridHelper = new THREE.GridHelper(240, 24, 0x334155, 0x1e293b);
    gridHelper.position.y = -1;
    scene.add(gridHelper);

    window.addEventListener('resize', () => resize(container));
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => resize(container));
      resizeObserver.observe(container);
    }

    function animate() {
      requestAnimationFrame(animate);
      if (controls) controls.update();
      renderer.render(scene, camera);
    }
    animate();
    initialized = true;
  }

  function resize(container) {
    if (!initialized || !container) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w > 10 && h > 10) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
  }

  function elevationToColor(t) {
    const stops = [
      [0.0, [26, 77, 46]],
      [0.25, [79, 119, 45]],
      [0.5, [186, 168, 122]],
      [0.75, [138, 116, 102]],
      [0.92, [225, 232, 240]],
      [1.0, [255, 255, 255]],
    ];
    for (let i = 0; i < stops.length - 1; i++) {
      if (t >= stops[i][0] && t <= stops[i + 1][0]) {
        const u = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
        const c0 = stops[i][1];
        const c1 = stops[i + 1][1];
        return [
          (c0[0] + (c1[0] - c0[0]) * u) / 255,
          (c0[1] + (c1[1] - c0[1]) * u) / 255,
          (c0[2] + (c1[2] - c0[2]) * u) / 255,
        ];
      }
    }
    return [1, 1, 1];
  }

  function renderElevationTextureCanvas(elevResult) {
    const w = elevResult.width;
    const h = elevResult.height;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(w, h);
    const span = Math.max(1e-3, elevResult.maxZ - elevResult.minZ);
    for (let i = 0; i < elevResult.grid.length; i++) {
      const t = Math.max(0, Math.min(1, (elevResult.grid[i] - elevResult.minZ) / span));
      const c = elevationToColor(t);
      const p = i * 4;
      imgData.data[p] = Math.round(c[0] * 255);
      imgData.data[p + 1] = Math.round(c[1] * 255);
      imgData.data[p + 2] = Math.round(c[2] * 255);
      imgData.data[p + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas;
  }

  function resampleGrid(grid, w, h, targetMaxRes) {
    const maxDim = Math.max(w, h);
    const scale = targetMaxRes / maxDim;
    const tw = Math.max(2, Math.round(w * scale));
    const th = Math.max(2, Math.round(h * scale));
    const out = new Float32Array(tw * th);

    for (let y = 0; y < th; y++) {
      const sy = (y / (th - 1)) * (h - 1);
      const y0 = Math.floor(sy);
      const y1 = Math.min(h - 1, y0 + 1);
      const dy = sy - y0;
      for (let x = 0; x < tw; x++) {
        const sx = (x / (tw - 1)) * (w - 1);
        const x0 = Math.floor(sx);
        const x1 = Math.min(w - 1, x0 + 1);
        const dx = sx - x0;
        const v00 = grid[y0 * w + x0];
        const v10 = grid[y0 * w + x1];
        const v01 = grid[y1 * w + x0];
        const v11 = grid[y1 * w + x1];
        out[y * tw + x] =
          v00 * (1 - dx) * (1 - dy) +
          v10 * dx * (1 - dy) +
          v01 * (1 - dx) * dy +
          v11 * dx * dy;
      }
    }
    return { grid: out, width: tw, height: th };
  }

  function updatePreview(elevResult, bounds, options = {}) {
    if (!initialized) return;
    if (terrainMesh) {
      scene.remove(terrainMesh);
      terrainMesh.geometry.dispose();
      if (terrainMesh.material.map) terrainMesh.material.map.dispose();
      terrainMesh.material.dispose();
    }

    const previewRes = Math.min(320, Math.max(elevResult.width, elevResult.height));
    const sampled = resampleGrid(elevResult.grid, elevResult.width, elevResult.height, previewRes);
    const pw = sampled.width;
    const ph = sampled.height;

    const previewWidthUnits = 160;
    const previewHeightUnits = previewWidthUnits * (bounds.realHeightMeters / bounds.realWidthMeters);
    const unitsPerMeter = previewWidthUnits / bounds.realWidthMeters;
    const exag = Number(options.exaggeration) || 1.0;

    const geom = new THREE.PlaneGeometry(previewWidthUnits, previewHeightUnits, pw - 1, ph - 1);
    geom.rotateX(-Math.PI / 2);

    const pos = geom.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const span = Math.max(1e-3, elevResult.maxZ - elevResult.minZ);
    const texMode = options.textureMode || 'elevation';

    let maxY = 0;
    for (let i = 0; i < pos.count; i++) {
      const zMeters = sampled.grid[i] - elevResult.minZ;
      const yVal = zMeters * unitsPerMeter * exag;
      if (yVal > maxY) maxY = yVal;
      pos.setY(i, yVal);
      const t = Math.max(0, Math.min(1, zMeters / span));
      if (texMode === 'greyscale') {
        colors[i * 3] = t;
        colors[i * 3 + 1] = t;
        colors[i * 3 + 2] = t;
      } else {
        const c = elevationToColor(t);
        colors[i * 3] = c[0];
        colors[i * 3 + 1] = c[1];
        colors[i * 3 + 2] = c[2];
      }
    }

    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();

    let mat;
    if (texMode === 'imagery' && options.albedoCanvas) {
      const tex = new THREE.CanvasTexture(options.albedoCanvas);
      if ('colorSpace' in tex && THREE.SRGBColorSpace) {
        tex.colorSpace = THREE.SRGBColorSpace;
      } else if (THREE.sRGBEncoding) {
        tex.encoding = THREE.sRGBEncoding;
      }
      mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.9,
        metalness: 0.02,
        side: THREE.DoubleSide,
        wireframe: Boolean(options.wireframe),
      });
    } else {
      mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.85,
        metalness: 0.05,
        side: THREE.DoubleSide,
        wireframe: Boolean(options.wireframe),
      });
    }

    terrainMesh = new THREE.Mesh(geom, mat);
    scene.add(terrainMesh);

    if (controls) {
      controls.target.set(0, maxY * 0.35, 0);
      controls.update();
    } else if (fallbackOrbit) {
      fallbackOrbit.target.set(0, maxY * 0.35, 0);
      fallbackOrbit.update();
    }
  }

  function setWireframe(flag) {
    if (terrainMesh) terrainMesh.material.wireframe = Boolean(flag);
  }

  function setSunElevation(deg) {
    if (!dirLight) return;
    const rad = (deg * Math.PI) / 180;
    const dist = 220;
    dirLight.position.set(Math.cos(rad) * dist * 0.7, Math.sin(rad) * dist, Math.cos(rad) * dist * 0.7);
  }

  function resetCamera() {
    if (!camera) return;
    if (controls) {
      camera.position.set(160, 130, 160);
      controls.target.set(0, 10, 0);
      controls.update();
    } else if (fallbackOrbit) {
      fallbackOrbit.reset();
    }
  }

  /**
   * Maps grid (ix, iy) + elevation to consistent right-handed 3D coordinates:
   * - Z-Up: X = East, Y = North, Z = Up
   * - Y-Up: X = East, Y = Up, Z = South (so looking from +Z toward -Z has North away, East right, Up +Y)
   */
  function makeCoordMapper(w, h, footprintX, footprintY, upAxis) {
    if (upAxis === 'zup') {
      return (ix, iy, elev) => [
        (ix / (w - 1) - 0.5) * footprintX,
        (0.5 - iy / (h - 1)) * footprintY,
        elev,
      ];
    }
    // Y-Up (standard OBJ / glTF / Three.js / Unity / Godot)
    return (ix, iy, elev) => [
      (ix / (w - 1) - 0.5) * footprintX,
      elev,
      (iy / (h - 1) - 0.5) * footprintY,
    ];
  }

  function exportSTL(elevResult, bounds, opts) {
    const targetRes = Math.min(Number(opts.mres) || 512, 2048);
    const sampled = resampleGrid(elevResult.grid, elevResult.width, elevResult.height, targetRes);
    const w = sampled.width;
    const h = sampled.height;

    const isReal = opts.scale === 'real';
    const exag = Number(opts.exaggeration) || 1.0;
    const upAxis = opts.upAxis || 'zup';
    const footprintX = isReal ? bounds.realWidthMeters : Number(opts.printWidth) || 150;
    const footprintY = footprintX * (bounds.realHeightMeters / bounds.realWidthMeters);
    const xyScale = footprintX / bounds.realWidthMeters;
    const baseThick = opts.shape === 'solid' ? (isReal ? 20 : Number(opts.baseThickness) || 5) : 0;

    const mapPt = makeCoordMapper(w, h, footprintX, footprintY, upAxis);
    const pt = (ix, iy, isBase = false) => {
      const elev = isBase ? 0 : (sampled.grid[iy * w + ix] - elevResult.minZ) * xyScale * exag + baseThick;
      return mapPt(ix, iy, elev);
    };

    const topTris = (w - 1) * (h - 1) * 2;
    const solidTris = opts.shape === 'solid' ? ((w - 1) * 4 + (h - 1) * 4 + 2) : 0;
    const totalTris = topTris + solidTris;

    const buf = new ArrayBuffer(84 + totalTris * 50);
    const dv = new DataView(buf);
    dv.setUint32(80, totalTris, true);

    let offset = 84;
    function writeTri(a, b, c) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      dv.setFloat32(offset, nx, true);
      dv.setFloat32(offset + 4, ny, true);
      dv.setFloat32(offset + 8, nz, true);
      dv.setFloat32(offset + 12, a[0], true);
      dv.setFloat32(offset + 16, a[1], true);
      dv.setFloat32(offset + 20, a[2], true);
      dv.setFloat32(offset + 24, b[0], true);
      dv.setFloat32(offset + 28, b[1], true);
      dv.setFloat32(offset + 32, b[2], true);
      dv.setFloat32(offset + 36, c[0], true);
      dv.setFloat32(offset + 40, c[1], true);
      dv.setFloat32(offset + 44, c[2], true);
      dv.setUint16(offset + 48, 0, true);
      offset += 50;
    }

    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const a = pt(x, y), b = pt(x + 1, y), c = pt(x, y + 1), d = pt(x + 1, y + 1);
        // CCW from above for both Y-Up and Z-Up
        writeTri(a, c, b);
        writeTri(b, c, d);
      }
    }

    if (opts.shape === 'solid') {
      for (let x = 0; x < w - 1; x++) {
        writeTri(pt(x, 0), pt(x + 1, 0), pt(x, 0, true));
        writeTri(pt(x + 1, 0), pt(x + 1, 0, true), pt(x, 0, true));

        writeTri(pt(x, h - 1), pt(x, h - 1, true), pt(x + 1, h - 1));
        writeTri(pt(x + 1, h - 1), pt(x, h - 1, true), pt(x + 1, h - 1, true));
      }
      for (let y = 0; y < h - 1; y++) {
        writeTri(pt(0, y), pt(0, y, true), pt(0, y + 1));
        writeTri(pt(0, y + 1), pt(0, y, true), pt(0, y + 1, true));

        writeTri(pt(w - 1, y), pt(w - 1, y + 1), pt(w - 1, y, true));
        writeTri(pt(w - 1, y + 1), pt(w - 1, y + 1, true), pt(w - 1, y, true));
      }
      writeTri(pt(0, 0, true), pt(w - 1, 0, true), pt(0, h - 1, true));
      writeTri(pt(w - 1, 0, true), pt(w - 1, h - 1, true), pt(0, h - 1, true));
    }

    return {
      blob: new Blob([buf], { type: 'application/octet-stream' }),
      triangles: totalTris,
      gridW: w,
      gridH: h,
    };
  }

  /**
   * Exports Wavefront OBJ + optional MTL material file.
   * Uses Uint8Array binary chunks (TextEncoder) so even large grids never hit V8 string limits.
   */
  function exportOBJ(elevResult, bounds, opts) {
    // OBJ is ASCII text: cap at 1024x1024 (2M tris, ~130 MB) to prevent 500MB+ viewer crashes;
    // for 2048x2048 use GLB or STL which are binary.
    const requestedRes = Number(opts.mres) || 512;
    const targetRes = Math.min(requestedRes, 1024);
    const sampled = resampleGrid(elevResult.grid, elevResult.width, elevResult.height, targetRes);
    const w = sampled.width;
    const h = sampled.height;

    const isReal = opts.scale === 'real';
    const exag = Number(opts.exaggeration) || 1.0;
    const upAxis = opts.upAxis || 'yup';
    const footprintX = isReal ? bounds.realWidthMeters : Number(opts.printWidth) || 150;
    const footprintY = footprintX * (bounds.realHeightMeters / bounds.realWidthMeters);
    const xyScale = footprintX / bounds.realWidthMeters;
    const mapPt = makeCoordMapper(w, h, footprintX, footprintY, upAxis);

    const hasMaterial = Boolean(opts.mtlFileName && opts.texFileName);
    const encoder = new TextEncoder();
    const binaryChunks = [];
    let bufStr = `# Heightmap & Terrain Generator OBJ Export\n# Grid: ${w} x ${h} | Up: ${upAxis.toUpperCase()} | Scale: ${isReal ? 'Real-world metres' : 'Print mm'}\n`;
    if (hasMaterial) {
      bufStr += `mtllib ${opts.mtlFileName}\n`;
    }
    bufStr += `o Terrain\n`;
    if (hasMaterial) {
      bufStr += `usemtl terrain_mat\n`;
    }

    const flush = () => {
      if (bufStr.length > 0) {
        binaryChunks.push(encoder.encode(bufStr));
        bufStr = '';
      }
    };

    for (let y = 0; y < h; y++) {
      const v = (1 - y / (h - 1)).toFixed(4);
      for (let x = 0; x < w; x++) {
        const elev = (sampled.grid[y * w + x] - elevResult.minZ) * xyScale * exag;
        const p = mapPt(x, y, elev);
        const u = (x / (w - 1)).toFixed(4);
        bufStr += `v ${p[0].toFixed(2)} ${p[1].toFixed(2)} ${p[2].toFixed(2)}\nvt ${u} ${v}\n`;
      }
      if (bufStr.length > 262144) flush();
    }

    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const a = y * w + x + 1;
        const b = a + 1;
        const c = (y + 1) * w + x + 1;
        const d = c + 1;
        bufStr += `f ${a}/${a} ${c}/${c} ${b}/${b}\nf ${b}/${b} ${c}/${c} ${d}/${d}\n`;
      }
      if (bufStr.length > 262144) flush();
    }
    flush();

    let mtlBlob = null;
    if (hasMaterial) {
      const mtlText = [
        '# Material file for Terrain OBJ',
        'newmtl terrain_mat',
        'Ka 0.2 0.2 0.2',
        'Kd 1.0 1.0 1.0',
        'Ks 0.05 0.05 0.05',
        'Ns 10.0',
        'd 1.0',
        'illum 2',
        `map_Kd ${opts.texFileName}`,
        '',
      ].join('\n');
      mtlBlob = new Blob([mtlText], { type: 'text/plain' });
    }

    return {
      blob: new Blob(binaryChunks, { type: 'text/plain' }),
      mtlBlob,
      triangles: (w - 1) * (h - 1) * 2,
      gridW: w,
      gridH: h,
      cappedFrom: requestedRes > targetRes ? requestedRes : null,
    };
  }

  /**
   * Exports Binary glTF 2.0 (.glb) with embedded PNG texture & PBR material in 1 single file!
   */
  async function exportGLB(elevResult, bounds, opts) {
    const targetRes = Math.min(Number(opts.mres) || 512, 2048);
    const sampled = resampleGrid(elevResult.grid, elevResult.width, elevResult.height, targetRes);
    const w = sampled.width;
    const h = sampled.height;
    const vertCount = w * h;
    const triCount = (w - 1) * (h - 1) * 2;

    const isReal = opts.scale === 'real';
    const exag = Number(opts.exaggeration) || 1.0;
    const upAxis = opts.upAxis || 'yup';
    const footprintX = isReal ? bounds.realWidthMeters : Number(opts.printWidth) || 150;
    const footprintY = footprintX * (bounds.realHeightMeters / bounds.realWidthMeters);
    const xyScale = footprintX / bounds.realWidthMeters;
    const mapPt = makeCoordMapper(w, h, footprintX, footprintY, upAxis);

    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint32Array(triCount * 3);

    const minP = [Infinity, Infinity, Infinity];
    const maxP = [-Infinity, -Infinity, -Infinity];

    for (let y = 0; y < h; y++) {
      const v = y / (h - 1); // glTF UV origin is top-left
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const elev = (sampled.grid[idx] - elevResult.minZ) * xyScale * exag;
        const p = mapPt(x, y, elev);
        positions[idx * 3] = p[0];
        positions[idx * 3 + 1] = p[1];
        positions[idx * 3 + 2] = p[2];
        for (let k = 0; k < 3; k++) {
          if (p[k] < minP[k]) minP[k] = p[k];
          if (p[k] > maxP[k]) maxP[k] = p[k];
        }
        uvs[idx * 2] = x / (w - 1);
        uvs[idx * 2 + 1] = v;
      }
    }

    let ii = 0;
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const a = y * w + x;
        const b = a + 1;
        const c = (y + 1) * w + x;
        const d = c + 1;
        indices[ii++] = a; indices[ii++] = c; indices[ii++] = b;
        indices[ii++] = b; indices[ii++] = c; indices[ii++] = d;
      }
    }

    // Optional embedded PNG texture
    let texBytes = null;
    if (opts.textureBlob) {
      texBytes = new Uint8Array(await opts.textureBlob.arrayBuffer());
    }

    const pad4 = (n) => (n + 3) & ~3;
    const posBytes = new Uint8Array(positions.buffer);
    const uvBytes = new Uint8Array(uvs.buffer);
    const idxBytes = new Uint8Array(indices.buffer);

    const posOffset = 0;
    const uvOffset = pad4(posOffset + posBytes.byteLength);
    const idxOffset = pad4(uvOffset + uvBytes.byteLength);
    const texOffset = pad4(idxOffset + idxBytes.byteLength);
    const totalBinLen = texBytes ? pad4(texOffset + texBytes.byteLength) : idxOffset + idxBytes.byteLength;

    const binBuf = new Uint8Array(totalBinLen);
    binBuf.set(posBytes, posOffset);
    binBuf.set(uvBytes, uvOffset);
    binBuf.set(idxBytes, idxOffset);
    if (texBytes) binBuf.set(texBytes, texOffset);

    const bufferViews = [
      { buffer: 0, byteOffset: posOffset, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: idxOffset, byteLength: idxBytes.byteLength, target: 34963 },
    ];

    const gltf = {
      asset: { version: '2.0', generator: 'Heightmap & Terrain Generator' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, name: 'Terrain' }],
      meshes: [
        {
          name: 'TerrainMesh',
          primitives: [
            {
              attributes: { POSITION: 0, TEXCOORD_0: 1 },
              indices: 2,
              material: 0,
            },
          ],
        },
      ],
      materials: [
        {
          name: 'TerrainMaterial',
          doubleSided: true,
          pbrMetallicRoughness: {
            baseColorFactor: [1, 1, 1, 1],
            metallicFactor: 0.0,
            roughnessFactor: 0.9,
          },
        },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: vertCount, type: 'VEC3', min: minP, max: maxP },
        { bufferView: 1, componentType: 5126, count: vertCount, type: 'VEC2' },
        { bufferView: 2, componentType: 5125, count: triCount * 3, type: 'SCALAR' },
      ],
      bufferViews,
      buffers: [{ byteLength: totalBinLen }],
    };

    if (texBytes) {
      bufferViews.push({ buffer: 0, byteOffset: texOffset, byteLength: texBytes.byteLength });
      gltf.images = [{ bufferView: 3, mimeType: 'image/png' }];
      gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
      gltf.textures = [{ sampler: 0, source: 0 }];
      gltf.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
    }

    const jsonStr = JSON.stringify(gltf);
    const jsonRaw = new TextEncoder().encode(jsonStr);
    const jsonPaddedLen = pad4(jsonRaw.byteLength);
    const jsonChunk = new Uint8Array(jsonPaddedLen);
    jsonChunk.fill(0x20); // space padding per glTF spec
    jsonChunk.set(jsonRaw, 0);

    const totalLen = 12 + 8 + jsonPaddedLen + 8 + totalBinLen;
    const header = new ArrayBuffer(12);
    const hdv = new DataView(header);
    hdv.setUint32(0, 0x46546c67, true); // 'glTF'
    hdv.setUint32(4, 2, true);          // version 2
    hdv.setUint32(8, totalLen, true);

    const jsonHdr = new ArrayBuffer(8);
    const jdv = new DataView(jsonHdr);
    jdv.setUint32(0, jsonPaddedLen, true);
    jdv.setUint32(4, 0x4e4f534a, true); // 'JSON'

    const binHdr = new ArrayBuffer(8);
    const bdv = new DataView(binHdr);
    bdv.setUint32(0, totalBinLen, true);
    bdv.setUint32(4, 0x004e4942, true); // 'BIN\0'

    return {
      blob: new Blob([header, jsonHdr, jsonChunk, binHdr, binBuf], { type: 'model/gltf-binary' }),
      triangles: triCount,
      gridW: w,
      gridH: h,
    };
  }

  return {
    init,
    resize,
    updatePreview,
    renderElevationTextureCanvas,
    setWireframe,
    setSunElevation,
    resetCamera,
    exportSTL,
    exportOBJ,
    exportGLB,
  };
})();
