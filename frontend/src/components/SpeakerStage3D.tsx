import { memo, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { dbToVisualNorm } from "@/lib/audioVisuals";
import { telemetryStore } from "@/lib/telemetryStore";
import { POSITION_PRESETS, type MixerState, type Role } from "@/types/mixer";

interface SpeakerStage3DProps {
  mixer: MixerState;
  targetFps?: number;
  paused?: boolean;
  intexIsWireless?: boolean;
  showThirdSpeaker?: boolean;
  roleLabels?: Record<Role, string>;
  onSoloRole?: (role: Role) => void;
}

interface HoverHud {
  role: Role;
  title: string;
  detail: string;
}

function tagRole(obj: THREE.Object3D, role: Role) {
  obj.userData.role = role;
  obj.traverse((child) => {
    child.userData.role = role;
  });
}

function createShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0, "rgba(0, 0, 0, 0.72)");
    grad.addColorStop(0.55, "rgba(0, 0, 0, 0.28)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createFloorGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 126);
    grad.addColorStop(0, "rgba(52, 211, 153, 0.14)");
    grad.addColorStop(0.42, "rgba(96, 165, 250, 0.06)");
    grad.addColorStop(0.72, "rgba(255, 255, 255, 0.015)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function drawLaptopScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  muted: boolean,
  ampIn: number,
  ampI: number,
  ampB: number,
  ampL: number,
  peaks: number[],
  balance: number,
  showThirdSpeaker: boolean
) {
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, w, h);

  // Subtle top bar glow
  const topGrad = ctx.createLinearGradient(0, 0, w, 0);
  topGrad.addColorStop(0, muted ? "rgba(239,68,68,0.18)" : "rgba(52,211,153,0.18)");
  topGrad.addColorStop(1, "rgba(255,255,255,0.02)");
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, w, 46);

  ctx.strokeStyle = muted ? "rgba(239,68,68,0.45)" : "rgba(52,211,153,0.36)";
  ctx.lineWidth = 3;
  ctx.strokeRect(5, 5, w - 10, h - 10);

  ctx.fillStyle = "#f4f4f5";
  ctx.font = "700 22px system-ui, sans-serif";
  ctx.fillText(showThirdSpeaker ? "PHASEMIX 3-OUT" : "PHASEMIX 2-OUT", 22, 34);

  ctx.fillStyle = muted ? "#ef4444" : "#34d399";
  ctx.beginPath();
  ctx.arc(w - 28, 26, 7, 0, Math.PI * 2);
  ctx.fill();

  // Horizontal subtle meter grid lines
  const baseBottom = h - 42;
  const maxBarH = 126;
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1.5;
  for (let g = 1; g <= 3; g++) {
    const gy = Math.round(baseBottom - (maxBarH * g) / 4);
    ctx.beginPath();
    ctx.moveTo(22, gy);
    ctx.lineTo(w - 22, gy);
    ctx.stroke();
  }

  const bars = showThirdSpeaker
    ? [
        { label: "IN", val: ampIn, peak: peaks[0], col: "#e4e4e7" },
        { label: "MAIN", val: ampI, peak: peaks[1], col: "#34d399" },
        { label: "AUX", val: ampB, peak: peaks[2], col: "#60a5fa" },
        { label: "PC", val: ampL, peak: peaks[3], col: "#a1a1aa" },
      ]
    : [
        { label: "IN", val: ampIn, peak: peaks[0], col: "#e4e4e7" },
        { label: "MAIN", val: ampI, peak: peaks[1], col: "#34d399" },
        { label: "PC", val: ampL, peak: peaks[3], col: "#a1a1aa" },
      ];

  const barW = showThirdSpeaker ? 72 : 98;
  const gap = showThirdSpeaker ? 40 : 54;
  const totalW = bars.length * barW + (bars.length - 1) * gap;
  const startX = Math.round((w - totalW) / 2);

  bars.forEach((b, i) => {
    const x = startX + i * (barW + gap);
    ctx.fillStyle = "#171a22";
    ctx.fillRect(x, baseBottom - maxBarH, barW, maxBarH);
    const bh = Math.max(5, Math.round(b.val * maxBarH));
    if (!muted) {
      const barGrad = ctx.createLinearGradient(0, baseBottom, 0, baseBottom - bh);
      barGrad.addColorStop(0, b.col);
      barGrad.addColorStop(1, "#ffffff");
      ctx.fillStyle = barGrad;
    } else {
      ctx.fillStyle = "#3f3f46";
    }
    ctx.fillRect(x, baseBottom - bh, barW, bh);

    // Peak hold cap
    const py = baseBottom - Math.max(5, Math.round(b.peak * maxBarH));
    ctx.fillStyle = muted ? "#52525b" : b.col;
    ctx.fillRect(x, py - 3, barW, 4);

    ctx.fillStyle = "#a1a1aa";
    ctx.font = "700 17px ui-monospace, monospace";
    const tw = ctx.measureText(b.label).width;
    ctx.fillText(b.label, x + (barW - tw) / 2, h - 16);
  });

  // Tiny stereo balance strip along the bottom edge
  const stripX = 110;
  const stripW = w - 220;
  const stripY = h - 7;
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(stripX, stripY, stripW, 3);
  const bx = stripX + stripW * (0.5 + (Math.max(-100, Math.min(100, balance)) / 200));
  ctx.fillStyle = muted ? "#52525b" : "#34d399";
  ctx.fillRect(bx - 12, stripY - 1, 24, 5);
}

export const SpeakerStage3D = memo(function SpeakerStage3D({
  mixer,
  targetFps = 60,
  paused = false,
  intexIsWireless = false,
  showThirdSpeaker = false,
  roleLabels,
  onSoloRole,
}: SpeakerStage3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const mixerRef = useRef(mixer);
  const fpsRef = useRef(targetFps);
  const pausedRef = useRef(paused);
  const wirelessRef = useRef(intexIsWireless);
  const thirdRef = useRef(showThirdSpeaker);
  const labelsRef = useRef<Record<Role, string>>(
    roleLabels ?? { intex: "Primary", boat: "Auxiliary", laptop: "Secondary" }
  );
  const soloCbRef = useRef(onSoloRole);
  const wakeRef = useRef<(() => void) | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);
  mixerRef.current = mixer;
  fpsRef.current = targetFps;
  pausedRef.current = paused;
  wirelessRef.current = intexIsWireless;
  thirdRef.current = showThirdSpeaker;
  if (roleLabels) labelsRef.current = roleLabels;
  soloCbRef.current = onSoloRole;

  const [hoverHud, setHoverHud] = useState<HoverHud | null>(null);
  const [cursorStyle, setCursorStyle] = useState<"grab" | "pointer">("grab");
  const [viewMoved, setViewMoved] = useState(false);

  useEffect(() => {
    wakeRef.current?.();
  }, [paused]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x101216, 0.068);

    const camera = new THREE.PerspectiveCamera(
      38,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      40
    );
    camera.position.set(0, 3.0, 5.1);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
      stencil: false,
    });
    renderer.setClearColor(0x101216, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = false;
    container.appendChild(renderer.domElement);

    // Three-point studio lighting + subtle emerald bounce light
    const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x0f1218, 0.85);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.45);
    keyLight.position.set(3.4, 6.2, 4.4);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.8);
    rimLight.position.set(-4.2, 3.0, -3.8);
    scene.add(rimLight);
    const listenerLight = new THREE.PointLight(0x34d399, 0.9, 5.5, 1.8);
    listenerLight.position.set(0, -0.1, 1.35);
    scene.add(listenerLight);

    const grid = new THREE.GridHelper(11, 20, 0x2a2f3a, 0x181c23);
    grid.position.y = -0.82;
    scene.add(grid);

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      textures.push(t);
      return t;
    };

    const shadowTex = trackTex(createShadowTexture());
    const glowTex = trackTex(createFloorGlowTexture());

    const floorGeo = trackGeo(new THREE.CircleGeometry(4.4, 48));
    const floorMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x14171d, roughness: 0.78, metalness: 0.18 })
    );
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.83;
    scene.add(floor);

    const glowGeo = trackGeo(new THREE.PlaneGeometry(5.6, 4.8));
    const glowMat = trackMat(
      new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, opacity: 0.85 })
    );
    const floorGlow = new THREE.Mesh(glowGeo, glowMat);
    floorGlow.rotation.x = -Math.PI / 2;
    floorGlow.position.set(0, -0.816, -0.2);
    scene.add(floorGlow);

    const shadowGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
    const shadowMat = trackMat(
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.85 })
    );
    const makeShadow = (sx: number, sz: number) => {
      const m = new THREE.Mesh(shadowGeo, shadowMat);
      m.rotation.x = -Math.PI / 2;
      m.scale.set(sx, sz, 1);
      m.position.y = -0.814;
      scene.add(m);
      return m;
    };

    const cabinetMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1c1f26, roughness: 0.42, metalness: 0.35 }));
    const baffleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x262b35, roughness: 0.34, metalness: 0.52 }));
    const metalMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.88 }));
    const coneMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x0e1015, roughness: 0.62, metalness: 0.24 }));
    const surroundMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2c303a, roughness: 0.82, metalness: 0.08 }));
    const portMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x08090c, roughness: 0.9, metalness: 0.1 }));

    const makeRingMat = () =>
      trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xe2e8f0,
          emissive: 0xe4e4e7,
          emissiveIntensity: 0.22,
          roughness: 0.2,
          metalness: 0.85,
        })
      );
    const ledMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x34d399, emissiveIntensity: 1.0 })
    );

    const satBoxGeo = trackGeo(new THREE.BoxGeometry(0.44, 0.78, 0.46));
    const satTrimGeo = trackGeo(new THREE.BoxGeometry(0.40, 0.74, 0.04));
    const satSurroundGeo = trackGeo(new THREE.TorusGeometry(0.118, 0.018, 10, 28));
    const satConeGeo = trackGeo(new THREE.CylinderGeometry(0.106, 0.042, 0.075, 24));
    const satPlugGeo = trackGeo(new THREE.SphereGeometry(0.032, 12, 10));
    const satTweetWaveGeo = trackGeo(new THREE.TorusGeometry(0.064, 0.012, 8, 22));
    const satTweetGeo = trackGeo(new THREE.SphereGeometry(0.044, 16, 12));
    const satRingGeo = trackGeo(new THREE.TorusGeometry(0.136, 0.009, 8, 32));
    const satLedGeo = trackGeo(new THREE.BoxGeometry(0.06, 0.012, 0.012));

    const subBoxGeo = trackGeo(new THREE.BoxGeometry(0.72, 0.74, 0.74));
    const subTrimGeo = trackGeo(new THREE.BoxGeometry(0.66, 0.68, 0.04));
    const subSurroundGeo = trackGeo(new THREE.TorusGeometry(0.22, 0.024, 10, 32));
    const subConeGeo = trackGeo(new THREE.CylinderGeometry(0.205, 0.088, 0.09, 26));
    const subDustGeo = trackGeo(new THREE.SphereGeometry(0.072, 16, 12));
    const subPortGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.055, 0.04));
    const subRingGeo = trackGeo(new THREE.TorusGeometry(0.246, 0.011, 8, 36));

    const waveGeo = trackGeo(new THREE.RingGeometry(0.24, 0.268, 42));
    const subWaveGeo = trackGeo(new THREE.RingGeometry(0.34, 0.372, 42));
    const listenerOuterGeo = trackGeo(new THREE.TorusGeometry(0.28, 0.011, 8, 40));
    const listenerInnerGeo = trackGeo(new THREE.TorusGeometry(0.13, 0.007, 8, 32));
    const listenerDotGeo = trackGeo(new THREE.CircleGeometry(0.038, 20));

    function buildSatellite() {
      const group = new THREE.Group();
      group.add(new THREE.Mesh(satBoxGeo, cabinetMat));
      const trim = new THREE.Mesh(satTrimGeo, baffleMat);
      trim.position.z = 0.225;
      group.add(trim);

      const surround = new THREE.Mesh(satSurroundGeo, surroundMat);
      surround.position.set(0, -0.09, 0.248);
      group.add(surround);

      const cone = new THREE.Mesh(satConeGeo, coneMat);
      cone.rotation.x = Math.PI / 2;
      cone.position.set(0, -0.09, 0.232);
      group.add(cone);

      const plug = new THREE.Mesh(satPlugGeo, metalMat);
      plug.position.set(0, -0.09, 0.26);
      group.add(plug);

      const twWave = new THREE.Mesh(satTweetWaveGeo, baffleMat);
      twWave.position.set(0, 0.17, 0.246);
      group.add(twWave);

      const tweeter = new THREE.Mesh(satTweetGeo, metalMat);
      tweeter.position.set(0, 0.17, 0.246);
      group.add(tweeter);

      const ringMat = makeRingMat();
      const ring = new THREE.Mesh(satRingGeo, ringMat);
      ring.position.set(0, -0.09, 0.256);
      group.add(ring);

      const led = new THREE.Mesh(satLedGeo, ringMat);
      led.position.set(0, 0.30, 0.248);
      group.add(led);

      tagRole(group, "intex");
      return { group, cone, plug, ringMat, shadow: makeShadow(1.15, 1.05) };
    }

    function buildSubwoofer() {
      const group = new THREE.Group();
      group.add(new THREE.Mesh(subBoxGeo, cabinetMat));
      const trim = new THREE.Mesh(subTrimGeo, baffleMat);
      trim.position.z = 0.36;
      group.add(trim);

      const surround = new THREE.Mesh(subSurroundGeo, surroundMat);
      surround.position.set(0, -0.04, 0.382);
      group.add(surround);

      const cone = new THREE.Mesh(subConeGeo, coneMat);
      cone.rotation.x = Math.PI / 2;
      cone.position.set(0, -0.04, 0.358);
      group.add(cone);

      const dust = new THREE.Mesh(subDustGeo, surroundMat);
      dust.scale.set(1, 1, 0.45);
      dust.position.set(0, -0.04, 0.39);
      group.add(dust);

      const port = new THREE.Mesh(subPortGeo, portMat);
      port.position.set(0, 0.255, 0.372);
      group.add(port);

      const ringMat = makeRingMat();
      const ring = new THREE.Mesh(subRingGeo, ringMat);
      ring.position.set(0, -0.04, 0.388);
      group.add(ring);

      tagRole(group, "intex");
      return { group, cone, dust, ringMat, shadow: makeShadow(1.55, 1.55) };
    }

    function buildBoatStone() {
      const group = new THREE.Group();
      const cylGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.96, 26));
      const grillGeo = trackGeo(new THREE.CylinderGeometry(0.246, 0.246, 0.68, 26, 1, true));
      const bRingGeo = trackGeo(new THREE.TorusGeometry(0.215, 0.015, 10, 28));
      const capGeo = trackGeo(new THREE.CylinderGeometry(0.175, 0.175, 0.032, 24));
      const ledGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.022, 0.022));

      const cyl = new THREE.Mesh(cylGeo, cabinetMat);
      cyl.rotation.z = Math.PI / 2;
      group.add(cyl);
      const grill = new THREE.Mesh(grillGeo, baffleMat);
      grill.rotation.z = Math.PI / 2;
      group.add(grill);

      const ringMat = makeRingMat();
      const ringL = new THREE.Mesh(bRingGeo, ringMat);
      ringL.rotation.y = Math.PI / 2;
      ringL.position.x = -0.47;
      group.add(ringL);
      const ringR = new THREE.Mesh(bRingGeo, ringMat);
      ringR.rotation.y = Math.PI / 2;
      ringR.position.x = 0.47;
      group.add(ringR);

      const capL = new THREE.Mesh(capGeo, coneMat);
      capL.rotation.z = Math.PI / 2;
      capL.position.x = -0.48;
      group.add(capL);
      const capR = new THREE.Mesh(capGeo, coneMat);
      capR.rotation.z = Math.PI / 2;
      capR.position.x = 0.48;
      group.add(capR);

      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(0, 0.23, 0.09);
      group.add(led);
      tagRole(group, "boat");
      return { group, capL, capR, ringMat, shadow: makeShadow(1.65, 0.95) };
    }

    // Crisp 512x256 Retina canvas for the laptop display
    const screenCanvas = document.createElement("canvas");
    screenCanvas.width = 512;
    screenCanvas.height = 256;
    const screenCtx = screenCanvas.getContext("2d");
    const screenTex = trackTex(new THREE.CanvasTexture(screenCanvas));
    screenTex.anisotropy = 4;
    const peaks = [0, 0, 0, 0];
    if (screenCtx) {
      drawLaptopScreen(screenCtx, 512, 256, false, 0, 0, 0, 0, peaks, 0, thirdRef.current);
      screenTex.needsUpdate = true;
    }

    function buildLaptop() {
      const group = new THREE.Group();
      const baseGeo = trackGeo(new THREE.BoxGeometry(1.12, 0.048, 0.76));
      const deckGeo = trackGeo(new THREE.BoxGeometry(0.92, 0.012, 0.34));
      const padGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.01, 0.20));
      const lidGeo = trackGeo(new THREE.BoxGeometry(1.12, 0.68, 0.028));
      const screenGeo = trackGeo(new THREE.PlaneGeometry(1.01, 0.58));
      const barGeo = trackGeo(new THREE.BoxGeometry(0.052, 0.014, 0.48));
      const screenMat = trackMat(new THREE.MeshBasicMaterial({ map: screenTex }));

      group.add(new THREE.Mesh(baseGeo, metalMat));
      const kb = new THREE.Mesh(deckGeo, coneMat);
      kb.position.set(0, 0.024, -0.09);
      group.add(kb);
      const trackpad = new THREE.Mesh(padGeo, baffleMat);
      trackpad.position.set(0, 0.023, 0.22);
      group.add(trackpad);

      const lidGroup = new THREE.Group();
      lidGroup.position.set(0, 0.02, -0.37);
      lidGroup.rotation.x = -0.26;
      const lid = new THREE.Mesh(lidGeo, cabinetMat);
      lid.position.set(0, 0.34, 0);
      lidGroup.add(lid);
      const screen = new THREE.Mesh(screenGeo, screenMat);
      screen.position.set(0, 0.34, 0.017);
      lidGroup.add(screen);
      group.add(lidGroup);

      const barMat = makeRingMat();
      const barL = new THREE.Mesh(barGeo, barMat);
      barL.position.set(-0.49, 0.03, 0);
      group.add(barL);
      const barR = new THREE.Mesh(barGeo, barMat);
      barR.position.set(0.49, 0.03, 0);
      group.add(barR);
      tagRole(group, "laptop");
      return { group, barMat, shadow: makeShadow(1.75, 1.35) };
    }

    function buildWaveRing(isSub = false) {
      const mat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xe4e4e7,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        })
      );
      const m = new THREE.Mesh(isSub ? subWaveGeo : waveGeo, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.y = -0.804;
      return { mesh: m, mat };
    }

    function buildBeam() {
      const geo = trackGeo(new THREE.BufferGeometry());
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = trackMat(
        new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.25 })
      );
      const line = new THREE.Line(geo, mat);
      scene.add(line);
      return { line, geo, mat };
    }

    // Sweet-spot listener reticle (unmistakably the listener spot in front of the laptop)
    const listenerGroup = new THREE.Group();
    const listenerMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.6, depthWrite: false })
    );
    const listenerOuter = new THREE.Mesh(listenerOuterGeo, listenerMat);
    listenerOuter.rotation.x = Math.PI / 2;
    const listenerInner = new THREE.Mesh(listenerInnerGeo, listenerMat);
    listenerInner.rotation.x = Math.PI / 2;
    const listenerDot = new THREE.Mesh(listenerDotGeo, listenerMat);
    listenerDot.rotation.x = -Math.PI / 2;
    listenerGroup.add(listenerOuter, listenerInner, listenerDot);
    listenerGroup.position.set(0, -0.802, 1.48);
    scene.add(listenerGroup);

    // Subtle stereo soundstage arc joining Left ↔ Right primary satellites
    const arcSegments = 32;
    const arcGeo = trackGeo(new THREE.BufferGeometry());
    arcGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((arcSegments + 1) * 3), 3));
    const arcMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.16 })
    );
    const stereoArc = new THREE.Line(arcGeo, arcMat);
    scene.add(stereoArc);

    const intexL = buildSatellite();
    const intexR = buildSatellite();
    const subL = buildSubwoofer();
    const subR = buildSubwoofer();
    const boat = buildBoatStone();
    const laptop = buildLaptop();

    // Per-driver floor waves — NO ghost center-back wave in 4.2 mode!
    const waveIntexL = buildWaveRing(false);
    const waveIntexR = buildWaveRing(false);
    const waveSubL = buildWaveRing(true);
    const waveSubR = buildWaveRing(true);
    const waveBoat = buildWaveRing(false);
    const waveLaptop = buildWaveRing(false);

    // Live routing beams connecting each active speaker to the sweet spot
    const beamIntexL = buildBeam();
    const beamIntexR = buildBeam();
    const beamBoat = buildBeam();
    const beamLaptop = buildBeam();

    const pickTargets = [intexL.group, intexR.group, subL.group, subR.group, boat.group, laptop.group];
    scene.add(...pickTargets);
    scene.add(waveIntexL.mesh, waveIntexR.mesh, waveSubL.mesh, waveSubR.mesh, waveBoat.mesh, waveLaptop.mesh);

    let yaw = 0.0;
    let targetYaw = 0.0;
    let pitch = 0.56;
    let targetPitch = 0.56;
    let dist = 5.45;
    let targetDist = 5.45;
    let dragging = false;
    let userOrbited = false;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;
    let visible = true;
    let activeHoverRole: Role | null = null;

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const findRoleAtPointer = (e: PointerEvent): Role | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(pickTargets, true);
      const hit = hits.find((h) => {
        let cur: THREE.Object3D | null = h.object;
        while (cur) {
          if (!cur.visible) return false;
          cur = cur.parent;
        }
        return true;
      });
      const r = hit?.object?.userData?.role;
      return r === "intex" || r === "boat" || r === "laptop" ? r : null;
    };

    const syncHoverHud = (r: Role | null) => {
      if (r === activeHoverRole) return;
      activeHoverRole = r;
      setCursorStyle(r ? "pointer" : "grab");
      if (!r) {
        setHoverHud(null);
        return;
      }
      const mx = mixerRef.current;
      const isSolo = mx.solo === r;
      const labels = labelsRef.current;
      const meta: Record<Role, { title: string; delay: number }> = {
        intex: {
          title: `${labels.intex} (${wirelessRef.current ? "Bluetooth" : "Wired"})`,
          delay: mx.intex_delay_ms,
        },
        boat: { title: labels.boat, delay: mx.boat_delay_ms },
        laptop: { title: labels.laptop, delay: mx.laptop_delay_ms },
      };
      setHoverHud({
        role: r,
        title: meta[r].title,
        detail: `${meta[r].delay} ms · ${isSolo ? "Solo active (click to clear)" : "Click to Solo"}`,
      });
    };

    const onDown = (e: PointerEvent) => {
      dragging = true;
      userOrbited = true;
      downX = e.clientX;
      downY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (dragging) {
        targetYaw -= (e.clientX - lastX) * 0.007;
        targetPitch = Math.max(0.22, Math.min(1.22, targetPitch + (e.clientY - lastY) * 0.006));
        lastX = e.clientX;
        lastY = e.clientY;
        setViewMoved(true);
        return;
      }
      syncHoverHud(findRoleAtPointer(e));
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (moved < 5) {
        const role = findRoleAtPointer(e);
        if (role) soloCbRef.current?.(role);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetDist = Math.max(3.6, Math.min(7.5, targetDist + e.deltaY * 0.003));
      setViewMoved(true);
    };
    const resetView = () => {
      userOrbited = false;
      targetYaw = 0.0;
      targetPitch = 0.56;
      targetDist = 5.45;
      setViewMoved(false);
    };
    resetViewRef.current = resetView;
    const onDblClick = () => resetView();
    const onLeave = () => syncHoverHud(null);

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", onDown);
    dom.addEventListener("pointerleave", onLeave);
    dom.addEventListener("wheel", onWheel, { passive: false });
    dom.addEventListener("dblclick", onDblClick);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    const io = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
    });
    io.observe(container);

    let raf = 0;
    let lastDraw = 0;
    let lastScreenDraw = 0;
    let elapsed = 0;
    const tmpVec = new THREE.Vector3();

    const colWhite = new THREE.Color(0xe2e8f0);
    const colGreen = new THREE.Color(0x34d399);
    const colBlue = new THREE.Color(0x60a5fa);
    const colAmber = new THREE.Color(0xfbbf24);
    const colDim = new THREE.Color(0x3f4452);

    const setBeam = (
      b: { line: THREE.Line; geo: THREE.BufferGeometry; mat: THREE.LineBasicMaterial },
      ax: number,
      ay: number,
      az: number,
      col: THREE.Color,
      opacity: number
    ) => {
      const attr = b.geo.getAttribute("position") as THREE.BufferAttribute;
      attr.setXYZ(0, ax, ay, az);
      attr.setXYZ(1, 0, -0.78, 1.48);
      attr.needsUpdate = true;
      b.mat.color.copy(col);
      b.mat.opacity = opacity;
    };

    const animate = (now: number) => {
      if (pausedRef.current) {
        raf = 0;
        lastDraw = 0;
        return;
      }
      raf = requestAnimationFrame(animate);
      if (!visible || document.hidden) return;

      const snap = telemetryStore.getSnapshot();
      const m = snap.meters;
      const mx = mixerRef.current;
      const mVol = snap.master_vol ?? mx.master_vol;
      const mMute = snap.master_mute ?? mx.master_mute;
      const solo = mx.solo;
      const ampIn = dbToVisualNorm(m.in_db, mVol, false, false);
      const ampI = dbToVisualNorm(
        m.intex_db,
        mVol,
        true,
        mMute || mx.intex_mute || (solo !== null && solo !== "intex"),
        wirelessRef.current
      );
      const ampB = dbToVisualNorm(
        m.boat_db,
        mVol,
        true,
        mMute || mx.boat_mute || (solo !== null && solo !== "boat")
      );
      const ampL = dbToVisualNorm(
        m.laptop_db,
        mVol,
        true,
        mMute || mx.laptop_mute || (solo !== null && solo !== "laptop")
      );

      // Smooth peak-hold decay for laptop display
      const rawAmps = [ampIn, ampI, ampB, ampL];
      for (let i = 0; i < 4; i++) {
        peaks[i] = Math.max(rawAmps[i], peaks[i] - 0.008);
      }

      const preset = POSITION_PRESETS.find((p) => p.id === mx.position_preset) ?? POSITION_PRESETS[0];
      const L = preset.layout;
      const widthScale = 0.72 + ((mx.intex_width - 50) / 100) * 0.56;
      const moving =
        intexL.group.position.distanceToSquared(
          tmpVec.set(L.intexL[0] * widthScale, L.intexL[1], L.intexL[2])
        ) > 0.001;

      const audioActive = ampIn > 0.01 || ampI + ampB + ampL > 0.01;
      const activeFps =
        dragging || moving || Math.abs(dist - targetDist) > 0.01 || audioActive
          ? fpsRef.current
          : Math.min(fpsRef.current, 30);
      if (activeFps < 55 && !dragging) {
        const interval = 1000 / Math.max(12, activeFps) - 1.5;
        if (lastDraw && now - lastDraw < interval) return;
      }

      const dt = Math.min(0.1, lastDraw ? (now - lastDraw) / 1000 : 0.0167);
      lastDraw = now;
      elapsed += dt;

      const lerpAlpha = 1 - Math.exp(-dt * 8.5);
      const camAlpha = 1 - Math.exp(-dt * 9.5);
      if (!userOrbited && !dragging) {
        targetYaw = Math.sin(elapsed * 0.18) * 0.18;
      }
      yaw += (targetYaw - yaw) * camAlpha;
      pitch += (targetPitch - pitch) * camAlpha;
      dist += (targetDist - dist) * camAlpha;

      const moveObj = (
        obj: THREE.Object3D,
        shadow: THREE.Mesh,
        x: number,
        y: number,
        z: number,
        lookAtListener = true
      ) => {
        tmpVec.set(x, y, z);
        obj.position.lerp(tmpVec, lerpAlpha);
        shadow.position.x = obj.position.x;
        shadow.position.z = obj.position.z;
        if (lookAtListener) obj.lookAt(0, obj.position.y, 1.48);
      };

      const hasThird = thirdRef.current;
      const isBtMode = wirelessRef.current;

      boat.group.visible = hasThird;
      boat.shadow.visible = hasThird;
      waveBoat.mesh.visible = hasThird;
      beamBoat.line.visible = hasThird;

      moveObj(intexL.group, intexL.shadow, L.intexL[0] * widthScale, L.intexL[1], L.intexL[2]);
      moveObj(intexR.group, intexR.shadow, L.intexR[0] * widthScale, L.intexR[1], L.intexR[2]);
      moveObj(subL.group, subL.shadow, L.subL[0] * (0.85 + 0.15 * widthScale), L.subL[1], L.subL[2]);
      moveObj(subR.group, subR.shadow, L.subR[0] * (0.85 + 0.15 * widthScale), L.subR[1], L.subR[2]);
      if (hasThird) {
        moveObj(boat.group, boat.shadow, L.boat[0], L.boat[1], L.boat[2], false);
      }
      moveObj(laptop.group, laptop.shadow, L.laptop[0], L.laptop[1], L.laptop[2], false);

      // Update stereo arc connecting Left satellite ↔ Right satellite
      const arcAttr = arcGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i <= arcSegments; i++) {
        const t = i / arcSegments;
        const ax = THREE.MathUtils.lerp(intexL.group.position.x, intexR.group.position.x, t);
        const az =
          THREE.MathUtils.lerp(intexL.group.position.z, intexR.group.position.z, t) -
          Math.sin(t * Math.PI) * 0.65;
        arcAttr.setXYZ(i, ax, -0.805, az);
      }
      arcAttr.needsUpdate = true;

      const bal = Math.max(-100, Math.min(100, mx.intex_balance)) / 100;
      const balL = bal > 0 ? 1 - bal * 0.65 : 1;
      const balR = bal < 0 ? 1 + bal * 0.65 : 1;

      const pulseI = Math.sin(elapsed * 26) * 0.036 * ampI;
      intexL.cone.position.z = 0.232 + pulseI * balL;
      intexL.plug.position.z = 0.26 + pulseI * balL;
      intexR.cone.position.z = 0.232 + pulseI * balR;
      intexR.plug.position.z = 0.26 + pulseI * balR;
      subL.cone.position.z = 0.358 + pulseI * 1.55 * balL;
      subL.dust.position.z = 0.39 + pulseI * 1.55 * balL;
      subR.cone.position.z = 0.358 + pulseI * 1.55 * balR;
      subR.dust.position.z = 0.39 + pulseI * 1.55 * balR;

      const intexHighlight = solo === "intex" || activeHoverRole === "intex";
      const intexTargetCol = solo !== null && solo !== "intex" ? colDim : intexHighlight ? colGreen : colWhite;
      intexL.ringMat.emissive.copy(intexTargetCol);
      intexR.ringMat.emissive.copy(intexTargetCol);
      intexL.ringMat.emissiveIntensity = (intexHighlight ? 0.55 : 0.2) + ampI * balL * 1.15;
      intexR.ringMat.emissiveIntensity = (intexHighlight ? 0.55 : 0.2) + ampI * balR * 1.15;
      subL.ringMat.emissive.copy(intexTargetCol);
      subR.ringMat.emissive.copy(intexTargetCol);
      subL.ringMat.emissiveIntensity = (intexHighlight ? 0.45 : 0.18) + ampI * balL * 1.25;
      subR.ringMat.emissiveIntensity = (intexHighlight ? 0.45 : 0.18) + ampI * balR * 1.25;

      const delayDiff = Math.abs(mx.intex_delay_ms - mx.laptop_delay_ms);
      const syncGood = hasThird
        ? delayDiff <= 8 && mx.intex_delay_ms > 0
        : isBtMode
          ? mx.intex_delay_ms <= 8 && mx.laptop_delay_ms >= 80
          : delayDiff <= 8;

      const beamColIntex = solo !== null && solo !== "intex" ? colDim : syncGood ? colGreen : colWhite;
      setBeam(
        beamIntexL,
        intexL.group.position.x,
        intexL.group.position.y - 0.1,
        intexL.group.position.z + 0.15,
        beamColIntex,
        solo !== null && solo !== "intex" ? 0.05 : 0.08 + ampI * balL * 0.34
      );
      setBeam(
        beamIntexR,
        intexR.group.position.x,
        intexR.group.position.y - 0.1,
        intexR.group.position.z + 0.15,
        beamColIntex,
        solo !== null && solo !== "intex" ? 0.05 : 0.08 + ampI * balR * 0.34
      );

      if (hasThird) {
        const boatSign = mx.boat_invert ? -1 : 1;
        const pulseB = Math.sin(elapsed * 30) * 0.028 * ampB * boatSign;
        boat.capL.position.x = -0.48 - pulseB;
        boat.capR.position.x = 0.48 + pulseB;
        const boatCol = mx.boat_invert
          ? colAmber
          : solo !== null && solo !== "boat"
            ? colDim
            : solo === "boat" || activeHoverRole === "boat"
              ? colGreen
              : colBlue;
        boat.ringMat.emissive.copy(boatCol);
        boat.ringMat.emissiveIntensity = (solo === "boat" || activeHoverRole === "boat" ? 0.55 : 0.22) + ampB * 1.1;
        ledMat.emissive.copy(mx.boat_invert ? colAmber : colGreen);
        ledMat.emissiveIntensity = 0.45 + ampB * 1.3;
        setBeam(
          beamBoat,
          boat.group.position.x,
          boat.group.position.y,
          boat.group.position.z + 0.2,
          boatCol,
          solo !== null && solo !== "boat" ? 0.04 : 0.08 + ampB * 0.34
        );
      }

      const laptopCol = mx.laptop_invert
        ? colAmber
        : solo !== null && solo !== "laptop"
          ? colDim
          : solo === "laptop" || activeHoverRole === "laptop"
            ? colGreen
            : colWhite;
      laptop.barMat.emissive.copy(laptopCol);
      laptop.barMat.emissiveIntensity = (solo === "laptop" || activeHoverRole === "laptop" ? 0.55 : 0.2) + ampL * 1.05;
      setBeam(
        beamLaptop,
        laptop.group.position.x,
        laptop.group.position.y + 0.04,
        laptop.group.position.z + 0.28,
        laptopCol,
        solo !== null && solo !== "laptop" ? 0.04 : 0.07 + ampL * 0.26
      );

      const sweetCol = mx.master_mute ? colDim : syncGood ? colGreen : colAmber;
      listenerMat.color.copy(sweetCol);
      listenerMat.opacity = mx.master_mute ? 0.2 : 0.42 + (ampI + (hasThird ? ampB : 0) + ampL) * 0.14;
      listenerLight.color.copy(sweetCol);
      listenerLight.intensity = mx.master_mute ? 0.2 : 0.55 + ampI * 0.9;
      arcMat.color.copy(syncGood ? colGreen : colWhite);
      arcMat.opacity = 0.1 + ampI * 0.18;

      const updateWave = (
        w: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial },
        x: number,
        z: number,
        amp: number,
        speed: number,
        phaseOffset: number,
        maxScale: number,
        col: THREE.Color
      ) => {
        w.mesh.position.x = x;
        w.mesh.position.z = z;
        const phase = (elapsed * speed + phaseOffset) % 1;
        const scale = 0.75 + phase * (maxScale + amp * 1.15);
        w.mesh.scale.set(scale, scale, 1);
        w.mat.color.copy(col);
        w.mat.opacity = (0.04 + amp * 0.28) * (1 - phase) * (1 - phase * 0.35);
      };

      const intexWaveCol = syncGood ? colGreen : colWhite;
      updateWave(waveIntexL, intexL.group.position.x, intexL.group.position.z, ampI * balL, 0.85, 0.0, 1.35, intexWaveCol);
      updateWave(waveIntexR, intexR.group.position.x, intexR.group.position.z, ampI * balR, 0.85, 0.18, 1.35, intexWaveCol);
      updateWave(waveSubL, subL.group.position.x, subL.group.position.z, ampI * balL, 0.58, 0.42, 1.5, intexWaveCol);
      updateWave(waveSubR, subR.group.position.x, subR.group.position.z, ampI * balR, 0.58, 0.62, 1.5, intexWaveCol);
      if (hasThird) {
        updateWave(waveBoat, boat.group.position.x, boat.group.position.z, ampB, 1.0, 0.25, 1.45, mx.boat_invert ? colAmber : colBlue);
      }
      updateWave(waveLaptop, laptop.group.position.x, laptop.group.position.z, ampL, 1.2, 0.0, 1.0, mx.laptop_invert ? colAmber : colWhite);

      if (screenCtx && now - lastScreenDraw >= 32) {
        lastScreenDraw = now;
        drawLaptopScreen(
          screenCtx,
          512,
          256,
          mMute || mx.master_mute,
          ampIn,
          ampI,
          ampB,
          ampL,
          peaks,
          mx.intex_balance,
          hasThird
        );
        screenTex.needsUpdate = true;
      }

      camera.position.set(
        Math.sin(yaw) * Math.cos(pitch) * dist,
        Math.sin(pitch) * dist + 0.25,
        Math.cos(yaw) * Math.cos(pitch) * dist - 0.12
      );
      camera.lookAt(0, -0.1, -0.32);

      renderer.render(scene, camera);
    };
    raf = pausedRef.current ? 0 : requestAnimationFrame(animate);
    wakeRef.current = () => {
      if (!pausedRef.current && !raf) {
        lastDraw = 0;
        raf = requestAnimationFrame(animate);
      }
    };

    return () => {
      cancelAnimationFrame(raf);
      wakeRef.current = null;
      ro.disconnect();
      io.disconnect();
      dom.removeEventListener("pointerdown", onDown);
      dom.removeEventListener("pointerleave", onLeave);
      dom.removeEventListener("wheel", onWheel);
      dom.removeEventListener("dblclick", onDblClick);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      textures.forEach((t) => t.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      if (dom.parentNode === container) container.removeChild(dom);
    };
  }, []);

  const delayDiff = Math.abs(mixer.intex_delay_ms - mixer.laptop_delay_ms);
  const synced = showThirdSpeaker
    ? delayDiff <= 8 && mixer.intex_delay_ms > 0
    : intexIsWireless
      ? mixer.intex_delay_ms <= 8 && mixer.laptop_delay_ms >= 80
      : delayDiff <= 8;

  const badgeText = showThirdSpeaker
    ? synced
      ? `SYNC ${mixer.intex_delay_ms} ms`
      : `OFFSET ${delayDiff} ms`
    : intexIsWireless
      ? `BT 4.2 · ${mixer.laptop_delay_ms} ms`
      : `WIRED 4.2 · ${Math.max(mixer.intex_delay_ms, mixer.laptop_delay_ms)} ms`;

  return (
    <div className="relative h-[240px] w-full overflow-hidden rounded-xl border border-white/[0.07] bg-[#101216] sm:h-[280px] xl:h-[300px] 2xl:h-[330px]">
      <div
        ref={mountRef}
        className={`h-full w-full ${cursorStyle === "pointer" ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"}`}
      />
      <div className="pointer-events-none absolute top-2.5 right-2.5 left-2.5 flex flex-wrap items-center justify-between gap-1.5">
        <span className="truncate rounded-md border border-white/[0.08] bg-black/55 px-2 py-0.5 text-[10.5px] font-medium text-zinc-300 backdrop-blur-md">
          {showThirdSpeaker ? "3-Output Stage" : "Dual Stage"} · Click speaker to Solo
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {viewMoved && (
            <button
              type="button"
              onClick={() => resetViewRef.current?.()}
              className="pointer-events-auto rounded-md border border-white/[0.12] bg-black/65 px-2 py-0.5 text-[10px] font-medium text-zinc-200 backdrop-blur-md transition hover:bg-black/85 hover:text-white"
            >
              Reset View
            </button>
          )}
          {mixer.solo && (
            <button
              type="button"
              onClick={() => soloCbRef.current?.(mixer.solo!)}
              className="pointer-events-auto rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-200 backdrop-blur-md transition hover:bg-emerald-500/30"
            >
              SOLO: {(roleLabels ?? { intex: "Primary", boat: "Auxiliary", laptop: "Secondary" })[mixer.solo]} ×
            </button>
          )}
          <span
            className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold backdrop-blur-md ${
              synced
                ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                : "border-amber-500/35 bg-amber-500/15 text-amber-300"
            }`}
          >
            {badgeText}
          </span>
        </div>
      </div>
      {hoverHud && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-white/15 bg-black/75 px-3 py-1.5 text-[11px] text-zinc-100 backdrop-blur-md">
          <div className="font-semibold">{hoverHud.title}</div>
          <div className="text-[10px] text-zinc-400">{hoverHud.detail}</div>
        </div>
      )}
    </div>
  );
});

export default SpeakerStage3D;
