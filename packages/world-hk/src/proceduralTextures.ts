import * as THREE from 'three';
import { RENDER_LAYER_MAIN, RENDER_LAYER_MIRROR } from './spec.js';

/**
 * Safe HTML5 canvas factory that returns null in headless Node/Vitest environments
 * without DOM Canvas support so unit tests execute cleanly without errors.
 */
export function createSafeCanvas(
  width: number,
  height: number,
): { readonly canvas: HTMLCanvasElement; readonly ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  return { canvas, ctx };
}

/** Deterministic PRNG (Mulberry32) so procedural textures look identical across runs. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds a procedural sunlit outdoor PMREM environment map (zenith sky + warm sun highlight
 * + horizon haze + concrete ground bounce) so PBR clearcoat paint, chrome trim, glass,
 * and leather dashboards exhibit authentic real-time specular reflections with zero downloads.
 */
export function createOutdoorEnvironmentTexture(
  renderer: THREE.WebGLRenderer,
  sunDirection = new THREE.Vector3(34, 52, 24),
): {
  readonly texture: THREE.Texture;
  readonly dispose: () => void;
} {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const skyDome = createAtmosphericSkyDome({ radius: 80, sunDirection });
  envScene.add(skyDome.mesh);

  // Subtle sunlit ground bounce + urban horizon bounce cards inside the IBL probe
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x5c6470 });
  const groundGeom = new THREE.PlaneGeometry(160, 160);
  groundGeom.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(groundGeom, groundMat);
  ground.position.y = -4;
  envScene.add(ground);

  // Warm sun reflection disc inside the probe for crisp clearcoat/glass highlights
  const sunBallGeom = new THREE.SphereGeometry(5.5, 16, 12);
  const sunBallMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 4.1, 3.4) });
  const sunBall = new THREE.Mesh(sunBallGeom, sunBallMat);
  sunBall.position.copy(sunDirection).normalize().multiplyScalar(55);
  envScene.add(sunBall);

  const rt = pmrem.fromScene(envScene, 0.035);
  skyDome.dispose();
  groundGeom.dispose();
  groundMat.dispose();
  sunBallGeom.dispose();
  sunBallMat.dispose();
  pmrem.dispose();

  return {
    texture: rt.texture,
    dispose() {
      rt.dispose();
    },
  };
}

/**
 * Creates a 1-draw-call sunlit Hong Kong atmospheric sky dome with procedural FBM
 * cumulus clouds, Rayleigh horizon scattering, and warm sun aureole — visible in
 * both main camera and mirror RenderTargets.
 */
export function createAtmosphericSkyDome(options?: {
  readonly radius?: number;
  readonly sunDirection?: THREE.Vector3;
}): {
  readonly mesh: THREE.Mesh;
  readonly dispose: () => void;
} {
  const radius = options?.radius ?? 240;
  const sunDir = (options?.sunDirection ?? new THREE.Vector3(34, 52, 24)).clone().normalize();

  const geometry = new THREE.SphereGeometry(radius, 36, 24);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color(0x2165c6) },
      uMidSkyColor: { value: new THREE.Color(0x5fa6ea) },
      uHorizonColor: { value: new THREE.Color(0xe6eff8) },
      uGroundColor: { value: new THREE.Color(0x8fa0b0) },
      uSunColor: { value: new THREE.Color(0xfff4d6) },
      uSunDir: { value: sunDir },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += amp * noise2D(p);
          p = rot * p * 2.04 + vec2(1.7, 9.2);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;
        vec3 sunD = normalize(uSunDir);

        vec3 col;
        if (h >= 0.0) {
          float lowMix = smoothstep(0.0, 0.22, h);
          float highMix = smoothstep(0.16, 0.82, h);
          col = mix(uHorizonColor, uMidSkyColor, lowMix);
          col = mix(col, uZenithColor, highMix);

          // Procedural volumetric-feel cumulus clouds projected onto high sky plane
          if (h > 0.03) {
            vec2 cloudUv = dir.xz / (h + 0.22) * 1.45 + vec2(1.8, -0.9);
            float n1 = fbm(cloudUv);
            float n2 = fbm(cloudUv * 2.1 + vec2(3.4, 2.1));
            float density = smoothstep(0.47, 0.78, n1 * 0.72 + n2 * 0.28);
            float horizonFade = smoothstep(0.03, 0.16, h) * smoothstep(0.95, 0.35, h);
            float cloudAlpha = density * horizonFade * 0.82;

            // Sunlit silver-white cloud tops & soft cool-grey cloud undersides
            float sunLit = clamp(dot(dir, sunD) * 0.5 + 0.5, 0.0, 1.0);
            vec3 cloudBase = mix(vec3(0.76, 0.82, 0.9), vec3(1.0, 0.99, 0.96), smoothstep(0.35, 0.78, n2 + sunLit * 0.25));
            col = mix(col, cloudBase, cloudAlpha);
          }
        } else {
          col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.25, h));
        }

        // Warm Mie scattering sun aureole + crisp solar disc
        float sunDot = max(dot(dir, sunD), 0.0);
        float mie = pow(sunDot, 7.0) * 0.26 + pow(sunDot, 64.0) * 0.52;
        float sunDisc = smoothstep(0.9985, 0.9994, sunDot) * 0.75;
        col += uSunColor * (mie + sunDisc) * smoothstep(-0.04, 0.08, h);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'hk_atmospheric_sky_dome';
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  mesh.layers.enable(RENDER_LAYER_MAIN);
  mesh.layers.enable(RENDER_LAYER_MIRROR);

  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

export interface AsphaltPbrTextureSet {
  readonly map: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  dispose(): void;
}

/**
 * Generates a tileable 1024px PBR weathered HK driving-yard concrete/asphalt texture set
 * (albedo + bump + roughness) with mineral aggregate, tar-sealed joints, and tire-scuff variation.
 */
export function createWeatheredAsphaltPbrTextures(
  repeatX = 20,
  repeatY = 18,
): AsphaltPbrTextureSet | null {
  const size = 1024;
  const albedo = createSafeCanvas(size, size);
  const bump = createSafeCanvas(size, size);
  const rough = createSafeCanvas(size, size);
  if (!albedo || !bump || !rough) {
    return null;
  }

  const rand = mulberry32(42079);
  const { ctx } = albedo;
  const { ctx: bCtx } = bump;
  const { ctx: rCtx } = rough;

  // Base warm-neutral weathered HK asphalt/concrete
  ctx.fillStyle = '#5c636c';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d4d4d4';
  rCtx.fillRect(0, 0, size, size);

  // Broad weathered moisture / tire-wear / sun-bleach mottling
  for (let i = 0; i < 120; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 40 + rand() * 130;
    const isLight = rand() > 0.48;

    const grad = ctx.createRadialGradient(x, y, 4, x, y, r);
    grad.addColorStop(0, isLight ? 'rgba(150, 158, 168, 0.11)' : 'rgba(34, 39, 46, 0.12)');
    grad.addColorStop(1, 'rgba(92, 99, 108, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);

    const rGrad = rCtx.createRadialGradient(x, y, 4, x, y, r);
    rGrad.addColorStop(0, isLight ? 'rgba(235,235,235,0.18)' : 'rgba(130,130,130,0.22)');
    rGrad.addColorStop(1, 'rgba(200,200,200,0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Fine stone aggregate grain (matching albedo & bump micro-relief)
  const aImg = ctx.getImageData(0, 0, size, size);
  const bImg = bCtx.getImageData(0, 0, size, size);
  const aData = aImg.data;
  const bData = bImg.data;

  for (let i = 0; i < aData.length; i += 4) {
    const grain = (rand() - 0.5) * 30;
    const pebble = rand() > 0.94 ? (rand() > 0.5 ? 24 : -26) : 0;
    const d = grain + pebble;
    aData[i] = Math.min(255, Math.max(0, (aData[i] ?? 92) + d));
    aData[i + 1] = Math.min(255, Math.max(0, (aData[i + 1] ?? 99) + d));
    aData[i + 2] = Math.min(255, Math.max(0, (aData[i + 2] ?? 108) + d));

    const bv = Math.min(255, Math.max(0, 128 + d * 2.1));
    bData[i] = bv;
    bData[i + 1] = bv;
    bData[i + 2] = bv;
  }
  ctx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Subtle tar-sealed concrete slab joints (2x2 slabs per tile)
  const drawJoint = (targetCtx: CanvasRenderingContext2D, stroke: string, width: number, offset = 0) => {
    targetCtx.strokeStyle = stroke;
    targetCtx.lineWidth = width;
    targetCtx.beginPath();
    targetCtx.moveTo(0, 512 + offset);
    targetCtx.lineTo(size, 512 + offset);
    targetCtx.moveTo(512 + offset, 0);
    targetCtx.lineTo(512 + offset, size);
    targetCtx.stroke();
  };
  drawJoint(ctx, 'rgba(28, 32, 38, 0.35)', 4, 0);
  drawJoint(ctx, 'rgba(185, 195, 208, 0.12)', 2, 3);
  drawJoint(bCtx, 'rgba(30, 30, 30, 0.75)', 5, 0);
  drawJoint(rCtx, 'rgba(95, 95, 95, 0.55)', 5, 0);

  // Fine organic micro-cracks
  ctx.strokeStyle = 'rgba(25, 29, 34, 0.22)';
  ctx.lineWidth = 1.5;
  for (let c = 0; c < 6; c += 1) {
    let cx = rand() * size;
    let cy = rand() * size;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 7; s += 1) {
      cx += (rand() - 0.5) * 44;
      cy += (rand() - 0.5) * 44;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  const configure = (c: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(c);
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };

  const map = configure(albedo.canvas, true);
  const bumpMap = configure(bump.canvas, false);
  const roughnessMap = configure(rough.canvas, false);

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose() {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Generates subtle automotive soft-touch leather/vinyl grain bump texture for dashboard,
 * steering wheel rim, and interior door cards.
 */
export function createLeatherGrainBumpTexture(repeatX = 6, repeatY = 6): THREE.CanvasTexture | null {
  const created = createSafeCanvas(256, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  const rand = mulberry32(9103);

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);

  // Pebbled automotive dashboard grain cells
  for (let i = 0; i < 2400; i += 1) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 1.2 + rand() * 2.2;
    const v = Math.floor(95 + rand() * 85);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates realistic center-console automotive infotainment & HVAC panel texture.
 */
export function createCenterConsoleTexture(): THREE.CanvasTexture | null {
  const created = createSafeCanvas(512, 384);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;

  // Brushed dark bezel
  ctx.fillStyle = '#151921';
  ctx.fillRect(0, 0, 512, 384);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 504, 376);

  // Top twin louvered AC vents
  for (const vx of [28, 272]) {
    ctx.fillStyle = '#090c12';
    ctx.beginPath();
    ctx.roundRect(vx, 18, 212, 68, 8);
    ctx.fill();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#252e3d';
    for (let sy = 30; sy <= 74; sy += 11) {
      ctx.fillRect(vx + 10, sy, 192, 4);
    }
    // Silver vent tab
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(vx + 96, 46, 20, 10);
  }

  // Hazard light triangle switch between vents
  ctx.fillStyle = '#7f1d1d';
  ctx.beginPath();
  ctx.roundRect(244, 36, 24, 32, 4);
  ctx.fill();
  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(256, 44);
  ctx.lineTo(248, 59);
  ctx.lineTo(264, 59);
  ctx.closePath();
  ctx.stroke();

  // Middle infotainment screen (sleek HK navigation / Part B status display)
  ctx.fillStyle = '#0c1624';
  ctx.beginPath();
  ctx.roundRect(28, 106, 456, 152, 10);
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Subtle stylized map grid inside screen
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.lineWidth = 2;
  for (let gx = 48; gx < 470; gx += 38) {
    ctx.beginPath();
    ctx.moveTo(gx, 114);
    ctx.lineTo(gx, 250);
    ctx.stroke();
  }
  for (let gy = 124; gy < 250; gy += 32) {
    ctx.beginPath();
    ctx.moveTo(36, gy);
    ctx.lineTo(476, gy);
    ctx.stroke();
  }
  // Route line + HK Part B header
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(82, 232);
  ctx.lineTo(190, 178);
  ctx.lineTo(352, 178);
  ctx.lineTo(410, 138);
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 22px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('HK PART B · 乙部考場', 48, 144);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 16px monospace';
  ctx.fillText('24°C  AUTO   A/C ON   10:15', 48, 242);

  // Lower HVAC rotary dials & backlit climate buttons
  for (const [dx, label] of [
    [118, 'TEMP'],
    [256, 'FAN'],
    [394, 'MODE'],
  ] as const) {
    ctx.fillStyle = '#0f141d';
    ctx.beginPath();
    ctx.arc(dx, 322, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(dx, 322, 24, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, dx, 326);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates weathered HK concrete perimeter wall texture (lower concrete plinth +
 * subtle red/white reflective warning stripe + weathered joints) so driving up to
 * the yard boundary NEVER looks like a flat untextured grey box!
 */
export function createPerimeterWallTexture(): THREE.CanvasTexture | null {
  const created = createSafeCanvas(512, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  const rand = mulberry32(5512);

  // Weathered precast concrete base
  ctx.fillStyle = '#b4bcc4';
  ctx.fillRect(0, 0, 512, 256);

  // Subtle concrete panel seams & vertical rain streaks
  for (let i = 0; i < 90; i += 1) {
    const x = rand() * 512;
    const w = 6 + rand() * 24;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(60, 68, 76, 0.08)' : 'rgba(240, 244, 248, 0.08)';
    ctx.fillRect(x, 0, w, 256);
  }
  ctx.fillStyle = 'rgba(45, 52, 60, 0.28)';
  for (let x = 128; x < 512; x += 128) {
    ctx.fillRect(x, 0, 3, 256);
  }

  // Darker damp weathering near bottom ground line
  const botGrad = ctx.createLinearGradient(0, 170, 0, 256);
  botGrad.addColorStop(0, 'rgba(40, 46, 54, 0)');
  botGrad.addColorStop(1, 'rgba(38, 44, 52, 0.42)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, 170, 512, 86);

  // Top precast concrete coping lip shadow
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, 0, 512, 18);
  ctx.fillStyle = 'rgba(30, 38, 48, 0.35)';
  ctx.fillRect(0, 18, 512, 6);

  // Subtle HK test-yard safety band (muted slate-blue stripe with white edge)
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(0, 96, 512, 18);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 92, 512, 4);
  ctx.fillRect(0, 114, 512, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(16, 1);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an alpha-tested galvanized chain-link wire mesh texture for the upper
 * perimeter security fence so the yard boundary opens visually onto trees and estates!
 */
export function createChainLinkFenceTexture(): THREE.CanvasTexture | null {
  const created = createSafeCanvas(256, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  ctx.clearRect(0, 0, 256, 256);

  // Crisp galvanized diamond wire mesh
  ctx.strokeStyle = 'rgba(180, 194, 206, 0.72)';
  ctx.lineWidth = 3;
  const step = 32;
  for (let i = -256; i <= 512; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i, 256);
    ctx.lineTo(i + 256, 0);
    ctx.stroke();
  }

  // Top and mid tension rail bars
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(0, 0, 256, 10);
  ctx.fillRect(0, 124, 256, 6);
  ctx.fillRect(0, 248, 256, 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 1);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an organic textured foliage albedo map for lush multi-cluster HK street trees.
 */
export function createFoliageTexture(): THREE.CanvasTexture | null {
  const created = createSafeCanvas(256, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  const rand = mulberry32(7731);

  ctx.fillStyle = '#2d5e34';
  ctx.fillRect(0, 0, 256, 256);

  const greens = ['#234d28', '#336b3a', '#438246', '#56984f', '#1d3f22'];
  for (let i = 0; i < 650; i += 1) {
    const x = rand() * 256;
    const y = rand() * 256;
    const rx = 5 + rand() * 11;
    const ry = 3 + rand() * 6;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rand() * Math.PI);
    ctx.fillStyle = greens[Math.floor(rand() * greens.length)] ?? '#336b3a';
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft 1-draw-call rounded-rectangle ambient-occlusion contact shadow
 * texture placed beneath every vehicle so cars stay grounded on all GPU tiers.
 */
export function createContactShadowTexture(): THREE.CanvasTexture | null {
  const created = createSafeCanvas(128, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  ctx.clearRect(0, 0, 128, 256);

  const layers: readonly { padX: number; padY: number; r: number; alpha: number }[] = [
    { padX: 5, padY: 8, r: 28, alpha: 0.14 },
    { padX: 11, padY: 16, r: 24, alpha: 0.22 },
    { padX: 17, padY: 25, r: 20, alpha: 0.3 },
    { padX: 23, padY: 34, r: 16, alpha: 0.4 },
  ];

  for (const l of layers) {
    ctx.fillStyle = `rgba(6, 10, 18, ${l.alpha})`;
    ctx.beginPath();
    ctx.roundRect(l.padX, l.padY, 128 - l.padX * 2, 256 - l.padY * 2, l.r);
    ctx.fill();
  }

  const wheelCenters: readonly [number, number][] = [
    [28, 62],
    [100, 62],
    [28, 194],
    [100, 194],
  ];
  for (const [wx, wy] of wheelCenters) {
    const g = ctx.createRadialGradient(wx, wy, 2, wx, wy, 24);
    g.addColorStop(0, 'rgba(4, 6, 12, 0.5)');
    g.addColorStop(1, 'rgba(4, 6, 12, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(wx - 24, wy - 24, 48, 48);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an authentic Hong Kong vehicle registration plate texture
 * (white reflective front / yellow reflective rear).
 */
export function createHkLicensePlateTexture(
  plateText: string,
  variant: 'front_white' | 'rear_yellow',
): THREE.CanvasTexture | null {
  const created = createSafeCanvas(256, 64);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  const isYellow = variant === 'rear_yellow';

  ctx.fillStyle = isYellow ? '#facc15' : '#f8fafc';
  ctx.fillRect(0, 0, 256, 64);

  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 60);

  ctx.fillStyle = '#0f172a';
  ctx.font = '900 40px "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(plateText, 128, 34);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates the iconic Hong Kong "學" (Learner Driver) red-on-white plate texture.
 */
export function createHkLearnerPlateTexture(): THREE.CanvasTexture | null {
  const created = createSafeCanvas(256, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 250, 250);

  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 14;
  ctx.strokeRect(18, 18, 220, 220);

  ctx.fillStyle = '#dc2626';
  ctx.fillRect(24, 24, 16, 208);
  ctx.fillRect(24, 216, 208, 16);

  ctx.fillStyle = '#dc2626';
  ctx.font = '900 132px "Noto Sans HK", "PingFang HK", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('學', 136, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates alternating red-and-white striped fiberglass sighting pole texture
 * for Hong Kong Part B traffic cones (雪糕筒棍).
 */
export function createStripedConePoleTexture(): THREE.CanvasTexture | null {
  const created = createSafeCanvas(64, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  const bandCount = 8;
  const bandH = 256 / bandCount;
  for (let i = 0; i < bandCount; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? '#dc2626' : '#f8fafc';
    ctx.fillRect(0, i * bandH, 64, bandH + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates yellow-painted weathered HK concrete kerb texture with subtle joint lines.
 */
export function createYellowKerbTexture(): THREE.CanvasTexture | null {
  const created = createSafeCanvas(256, 64);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  const rand = mulberry32(8831);

  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 256, 64);

  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, 'rgba(254, 240, 138, 0.26)');
  grad.addColorStop(0.68, 'rgba(202, 138, 4, 0.08)');
  grad.addColorStop(1, 'rgba(55, 50, 42, 0.42)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = 'rgba(55, 48, 22, 0.36)';
  for (let x = 64; x < 256; x += 64) {
    ctx.fillRect(x, 0, 3, 64);
  }

  for (let i = 0; i < 500; i += 1) {
    const x = rand() * 256;
    const y = rand() * 64;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(30,25,10,0.09)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates high-detail 1024px Hong Kong public housing & urban residential facade textures
 * with sunlit sky-reflecting glass panes, concrete AC hoods, balconies, weathering & podiums.
 */
export function createHkEstateFacadeTexture(
  variant: 'cream_harmony' | 'coastal_blue_grey',
): THREE.CanvasTexture | null {
  const size = 1024;
  const created = createSafeCanvas(size, size);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  const rand = mulberry32(variant === 'cream_harmony' ? 1997 : 2047);

  const isCream = variant === 'cream_harmony';

  // Vertical concrete gradient (sunlit top -> subtly shaded street podium)
  const wallGrad = ctx.createLinearGradient(0, 0, 0, size);
  if (isCream) {
    wallGrad.addColorStop(0, '#ebe3d5');
    wallGrad.addColorStop(0.82, '#d8cebd');
    wallGrad.addColorStop(1, '#bfb4a2');
  } else {
    wallGrad.addColorStop(0, '#e3ebf3');
    wallGrad.addColorStop(0.82, '#ccd7e3');
    wallGrad.addColorStop(1, '#aebdca');
  }
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle architectural tile/stucco noise
  for (let i = 0; i < 240; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(40,48,58,0.05)';
    ctx.fillRect(x, y, 14 + rand() * 38, 30 + rand() * 80);
  }

  // Central stair-core vertical architectural bay
  ctx.fillStyle = isCream ? '#cfc2ad' : '#bac9d8';
  ctx.fillRect(452, 0, 120, size);
  ctx.fillStyle = isCream ? '#c47247' : '#3a7eb0';
  ctx.fillRect(440, 0, 12, size);
  ctx.fillRect(572, 0, 12, size);

  // 18 apartment storeys with recessed shaded reveals, sky-tinted glass, mullions & AC units
  const floors = 18;
  const floorH = 910 / floors;
  const windowCols = [34, 130, 232, 328, 616, 712, 814, 910];

  for (let f = 0; f < floors; f += 1) {
    const yTop = f * floorH;

    // Concrete floor slab ledge & underside drop shadow
    ctx.fillStyle = isCream ? '#f4efe6' : '#eef4fa';
    ctx.fillRect(0, yTop, size, 4);
    ctx.fillStyle = 'rgba(42, 48, 58, 0.22)';
    ctx.fillRect(0, yTop + 4, size, 5);

    // Central stairwell louvered slot
    ctx.fillStyle = '#334155';
    ctx.fillRect(486, yTop + 10, 52, floorH - 18);
    ctx.fillStyle = '#64748b';
    for (let ly = yTop + 14; ly < yTop + floorH - 12; ly += 6) {
      ctx.fillRect(488, ly, 48, 2);
    }

    for (const wx of windowCols) {
      const ww = 70;
      const wh = floorH - 18;
      const wy = yTop + 10;

      // Deep concrete window recess shadow
      ctx.fillStyle = 'rgba(22, 28, 38, 0.55)';
      ctx.fillRect(wx - 3, wy - 2, ww + 6, wh + 4);

      // Sunlit sky-reflecting glass gradient inside window
      const gGrad = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
      const tone = rand();
      if (tone > 0.65) {
        gGrad.addColorStop(0, '#7297b8');
        gGrad.addColorStop(0.5, '#3b5672');
        gGrad.addColorStop(1, '#1e2c3e');
      } else if (tone > 0.28) {
        gGrad.addColorStop(0, '#5a7896');
        gGrad.addColorStop(0.6, '#2d3f54');
        gGrad.addColorStop(1, '#1a2433');
      } else {
        // Warm interior curtain glow on select flats
        gGrad.addColorStop(0, '#8d8372');
        gGrad.addColorStop(0.5, '#4b4946');
        gGrad.addColorStop(1, '#232833');
      }
      ctx.fillStyle = gGrad;
      ctx.fillRect(wx, wy, ww, wh);

      // Aluminum frame & mullions
      ctx.strokeStyle = '#b4c0cc';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(wx, wy, ww, wh);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(wx + ww * 0.5 - 1, wy, 2.5, wh);
      ctx.fillRect(wx, wy + wh * 0.56, ww, 2);

      // Projecting concrete sun-hood above window + AC unit box underneath
      ctx.fillStyle = isCream ? '#f3eee4' : '#edf3f8';
      ctx.fillRect(wx - 4, wy - 4, ww + 8, 5);
      ctx.fillStyle = '#cfd8e3';
      ctx.fillRect(wx + 4, wy + wh + 2, 24, 10);
      ctx.fillStyle = '#475569';
      ctx.fillRect(wx + 7, wy + wh + 4, 12, 6);
    }
  }

  // Ground-floor urban shopping/lobby podium colonnade (y = 910..1024)
  ctx.fillStyle = isCream ? '#8e8477' : '#738598';
  ctx.fillRect(0, 910, size, 114);
  ctx.fillStyle = isCream ? '#c47247' : '#2563eb';
  ctx.fillRect(0, 906, size, 12); // Podium fascia canopy
  for (let sx = 24; sx < size - 40; sx += 116) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(sx, 934, 88, 78);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.16)';
    ctx.fillRect(sx + 6, 940, 76, 30);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a crisp painted ground bay stencil (e.g. "S位", "L位", "LGV 1m", "掉頭", "15%斜路")
 * on a transparent canvas so it blends directly over the weathered concrete/asphalt.
 */
export function createGroundStencilTexture(
  primaryText: string,
  secondaryText: string,
  colorHex = '#f8fafc',
): THREE.CanvasTexture | null {
  const created = createSafeCanvas(512, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;
  ctx.clearRect(0, 0, 512, 256);

  ctx.globalAlpha = 0.88;
  ctx.fillStyle = colorHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = '900 108px "Noto Sans HK", "PingFang HK", "Microsoft JhengHei", sans-serif';
  ctx.fillText(primaryText, 256, 98);

  if (secondaryText) {
    ctx.font = '800 50px "Arial Black", sans-serif';
    ctx.fillText(secondaryText, 256, 192);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an authentic Hong Kong blue-and-white driving test station signpost texture.
 */
export function createHkStationSignTexture(
  zhTitle: string,
  enSubtitle: string,
  badgeText?: string,
): THREE.CanvasTexture | null {
  const created = createSafeCanvas(512, 256);
  if (!created) {
    return null;
  }
  const { canvas, ctx } = created;

  ctx.fillStyle = '#1447a6';
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.roundRect(14, 14, 484, 228, 18);
  ctx.stroke();

  if (badgeText) {
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.roundRect(34, 32, 134, 42, 8);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 24px "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, 101, 54);
  }

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 66px "Noto Sans HK", "PingFang HK", "Microsoft JhengHei", sans-serif';
  ctx.fillText(zhTitle, 256, badgeText ? 124 : 104);

  ctx.fillStyle = '#dbeafe';
  ctx.font = '800 34px "Arial", sans-serif';
  ctx.fillText(enSubtitle, 256, badgeText ? 196 : 186);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
