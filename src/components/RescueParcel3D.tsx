import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Moon, RotateCcw, Sun } from 'lucide-react';
import type { LanguageCode } from '../shared/types.ts';

export type StoryStageId = 'failed' | 'chat' | 'reroute' | 'writeback' | 'delivered';
export type StudioMood = 'daylight' | 'twilight';

interface RescueParcel3DProps {
  awb?: string;
  brand?: string;
  city?: string;
  pincode?: string;
  codAmount?: number;
  stage?: StoryStageId;
  lang?: LanguageCode;
  mood?: StudioMood;
  onMoodChange?: (mood: StudioMood) => void;
  /** Compact height when embedded inside a sticky scrollytelling column */
  fillContainer?: boolean;
}

interface CameraPreset {
  pos: [number, number, number];
  target: [number, number, number];
}

const CAMERA_PRESETS: Record<StoryStageId, CameraPreset> = {
  // Wide establishing shot centered on the wrong address + paused van
  failed: {
    pos: [0.8, 5.2, 8.9],
    target: [0.25, 0.85, -0.25],
  },
  // Intimate hero framing on the electric van + floating multilingual WhatsApp bubble
  chat: {
    pos: [-0.45, 3.35, 6.2],
    target: [0.1, 1.45, 0.35],
  },
  // Elevated arc view framing wrong house → golden reroute curve → verified house
  reroute: {
    pos: [4.85, 4.75, 4.9],
    target: [1.95, 1.05, -0.35],
  },
  // Over-the-shoulder angle from behind the TMS Hub down the glowing forest-green route
  writeback: {
    pos: [-5.3, 3.4, 4.25],
    target: [-0.35, 0.85, 0.65],
  },
  // Warm low-angle close-up on the verified doorstep, parcel, and lit amber window
  delivered: {
    pos: [4.5, 2.35, 4.95],
    target: [2.25, 0.72, 0.95],
  },
};

const BUBBLE_COPY: Record<
  LanguageCode,
  {
    langLabel: string;
    failed: [string, string];
    chat: [string, string];
    reroute: [string, string];
    writeback: [string, string];
    delivered: [string, string];
  }
> = {
  en: {
    langLabel: 'EN',
    failed: ['Attempt #1 Failed', 'Customer unreachable at door'],
    chat: ['Tomorrow evening?', 'Yes, confirmed ✓'],
    reroute: ['Pin 41102 rejected ✗', 'Verified 411021 ✓'],
    writeback: ['500 timeout · Retrying', 'Idempotent match · 1 write ✓'],
    delivered: ['Rescued before RTO', 'Doorstep delivered · ₹175 saved'],
  },
  hinglish: {
    langLabel: 'Hinglish',
    failed: ['Attempt #1 Fail', 'Phone switch off tha'],
    chat: ['Kal shaam theek hai?', 'Haan sahi hai ✓'],
    reroute: ['Pin 41102 galat ✗', '411021 verified ✓'],
    writeback: ['TMS 500 · Retry safe', '1 hi reschedule book hua ✓'],
    delivered: ['RTO se bach gaya', 'Deliver hua · ₹175 bache'],
  },
  hi: {
    langLabel: 'हिन्दी',
    failed: ['प्रयास #1 विफल', 'ग्राहक से संपर्क नहीं'],
    chat: ['कल शाम डिलीवरी?', 'हाँ, सही है ✓'],
    reroute: ['पिन 41102 अमान्य ✗', '411021 सत्यापित ✓'],
    writeback: ['TMS 500 · सुरक्षित पुनः प्रयास', 'केवल 1 बुकिंग दर्ज ✓'],
    delivered: ['RTO से सुरक्षित', 'डिलीवरी सफल · ₹175 बचे'],
  },
  ta: {
    langLabel: 'தமிழ்',
    failed: ['முயற்சி #1 தோல்வி', 'தொடர்பு கொள்ளவில்லை'],
    chat: ['நாளை மாலை வரலாமா?', 'ஆம், சரி ✓'],
    reroute: ['பின் 64101 தவறு ✗', '641012 சரி ✓'],
    writeback: ['TMS 500 · மீண்டும் முயற்சி', 'ஒரே ஒரு பதிவு ✓'],
    delivered: ['RTO தவிர்க்கப்பட்டது', 'வெற்றிகரமாக விநியோகம் ✓'],
  },
};

const STAGE_TAG: Record<StoryStageId, { num: string; title: string }> = {
  failed: { num: '00', title: 'Failed Attempt' },
  chat: { num: '01', title: 'WhatsApp Rescue' },
  reroute: { num: '02', title: 'Guardrail Reroute' },
  writeback: { num: '03', title: 'Idempotent TMS Sync' },
  delivered: { num: '04', title: 'Lit Doorstep' },
};

function createPlinthTexture(mood: StudioMood): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(512, 512, 60, 512, 512, 512);
  if (mood === 'daylight') {
    grad.addColorStop(0, '#FBF9F5');
    grad.addColorStop(0.76, '#ECE6DC');
    grad.addColorStop(1, '#DED7C9');
  } else {
    grad.addColorStop(0, '#232B27');
    grad.addColorStop(0.76, '#18201C');
    grad.addColorStop(1, '#111714');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Architectural map grid
  ctx.strokeStyle = mood === 'daylight' ? 'rgba(22,22,20,0.06)' : 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1.5;
  for (let i = 128; i < 1024; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(1024, i);
    ctx.stroke();
  }
  ctx.strokeStyle = mood === 'daylight' ? 'rgba(31,81,59,0.18)' : 'rgba(200,161,90,0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(512, 512, 468, 0, Math.PI * 2);
  ctx.stroke();

  // Gentle stylized park blocks
  ctx.fillStyle = mood === 'daylight' ? 'rgba(31,81,59,0.07)' : 'rgba(52,211,153,0.06)';
  ctx.beginPath();
  ctx.roundRect(140, 210, 170, 110, 24);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(690, 660, 180, 110, 24);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBubbleTexture(
  stage: StoryStageId,
  lang: LanguageCode,
  awb: string,
  brand: string
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 360;
  const ctx = c.getContext('2d')!;
  const [line1, line2] = BUBBLE_COPY[lang][stage];
  const isFail = stage === 'failed';
  const isAmber = stage === 'reroute' || stage === 'writeback';
  const accent = isFail ? '#C24D3A' : isAmber ? '#B47B38' : '#1F513B';
  const badge =
    stage === 'failed'
      ? 'NDR EVENT'
      : stage === 'writeback'
        ? 'TMS WRITE-BACK'
        : `WHATSAPP · ${BUBBLE_COPY[lang].langLabel.toUpperCase()}`;

  ctx.clearRect(0, 0, 768, 360);

  // Rounded porcelain chat card
  ctx.fillStyle = '#FAF8F4';
  ctx.beginPath();
  ctx.roundRect(24, 24, 720, 286, 44);
  ctx.fill();

  // Crisp accent border
  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.stroke();

  // Chat tail
  ctx.fillStyle = '#FAF8F4';
  ctx.beginPath();
  ctx.moveTo(354, 308);
  ctx.lineTo(384, 344);
  ctx.lineTo(414, 308);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(354, 308);
  ctx.lineTo(384, 344);
  ctx.lineTo(414, 308);
  ctx.stroke();

  // Header strip
  ctx.fillStyle = accent;
  ctx.font = '600 22px monospace';
  ctx.fillText(`${badge}  ·  ${brand.toUpperCase().slice(0, 12)}`, 64, 84);

  ctx.fillStyle = '#E5DFD3';
  ctx.fillRect(64, 108, 640, 2);

  // Line 1
  ctx.fillStyle = '#66635B';
  ctx.font = '500 32px sans-serif';
  ctx.fillText(line1, 64, 170);

  // Line 2
  ctx.fillStyle = '#161614';
  ctx.font = '700 39px sans-serif';
  ctx.fillText(line2, 64, 234);

  // Footer AWB
  ctx.fillStyle = '#8C877C';
  ctx.font = '500 20px monospace';
  ctx.fillText(`AWB ${awb}`, 64, 280);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSignTexture(text: string, bg: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = fg;
  ctx.font = '600 42px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShadowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 118);
  g.addColorStop(0, 'rgba(22,20,16,0.38)');
  g.addColorStop(1, 'rgba(22,20,16,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

export function RescueParcel3D({
  awb = 'DLVSAMPLE100001',
  brand = 'Wakefit',
  city = 'Bengaluru',
  pincode = '560038',
  codAmount = 749,
  stage = 'failed',
  lang = 'hinglish',
  mood = 'daylight',
  onMoodChange,
  fillContainer = false,
}: RescueParcel3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [internalMood, setInternalMood] = useState<StudioMood>(mood);
  const [userOrbiting, setUserOrbiting] = useState(false);
  const [webglError, setWebglError] = useState(false);

  const activeMood = onMoodChange ? mood : internalMood;

  const stageRef = useRef<StoryStageId>(stage);
  const langRef = useRef<LanguageCode>(lang);
  const moodRef = useRef<StudioMood>(activeMood);
  const cameraFollowRef = useRef(true);
  const camTargetPosRef = useRef(new THREE.Vector3(...CAMERA_PRESETS[stage].pos));
  const camTargetLookRef = useRef(new THREE.Vector3(...CAMERA_PRESETS[stage].target));

  const sceneRef = useRef<THREE.Scene | null>(null);
  const floorMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const plinthMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const plinthTexRef = useRef<THREE.CanvasTexture | null>(null);
  const bubbleMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const bubbleTexRef = useRef<THREE.CanvasTexture | null>(null);
  const routeMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const hubBeaconMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const goodWinMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const porchLightRef = useRef<THREE.PointLight | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const rerouteMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const pinSignMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const pinSignTexRef = useRef<THREE.CanvasTexture | null>(null);

  // Sync stage, language, live AWB/brand/pincode + re-aim camera smoothly on every chapter shift
  useEffect(() => {
    stageRef.current = stage;
    langRef.current = lang;

    // Re-engage gentle cinematic camera glide whenever the story chapter changes
    const preset = CAMERA_PRESETS[stage];
    camTargetPosRef.current.set(...preset.pos);
    camTargetLookRef.current.set(...preset.target);
    cameraFollowRef.current = true;
    setUserOrbiting(false);

    if (bubbleMatRef.current) {
      const old = bubbleTexRef.current;
      const next = createBubbleTexture(stage, lang, awb, brand);
      bubbleMatRef.current.map = next;
      bubbleMatRef.current.needsUpdate = true;
      bubbleTexRef.current = next;
      old?.dispose();
    }

    if (routeMatRef.current) {
      const color =
        stage === 'failed' ? 0xc24d3a : stage === 'reroute' || stage === 'writeback' ? 0xb47b38 : 0x1f513b;
      routeMatRef.current.color.setHex(color);
      routeMatRef.current.emissive.setHex(color);
      routeMatRef.current.emissiveIntensity =
        stage === 'delivered' || stage === 'writeback' ? 0.36 : 0.14;
    }

    if (rerouteMatRef.current) {
      rerouteMatRef.current.opacity = stage === 'reroute' ? 0.96 : 0.32;
      rerouteMatRef.current.emissiveIntensity = stage === 'reroute' ? 0.42 : 0.0;
    }

    if (hubBeaconMatRef.current) {
      hubBeaconMatRef.current.color.setHex(stage === 'writeback' ? 0xd4af6a : 0x1f513b);
      hubBeaconMatRef.current.emissive.setHex(stage === 'writeback' ? 0xd4af6a : 0x1f513b);
      hubBeaconMatRef.current.emissiveIntensity = stage === 'writeback' ? 1.2 : 0.12;
    }

    if (goodWinMatRef.current) {
      goodWinMatRef.current.emissive.setHex(stage === 'delivered' ? 0xf5b963 : 0x3b4d42);
      goodWinMatRef.current.emissiveIntensity = stage === 'delivered' ? 1.45 : 0.08;
    }

    if (porchLightRef.current) {
      porchLightRef.current.intensity = stage === 'delivered' ? 2.4 : 0.0;
    }
  }, [stage, lang, awb, brand]);

  // Refresh verified house PIN sign if prop updates
  useEffect(() => {
    if (!pinSignMatRef.current) return;
    const old = pinSignTexRef.current;
    const next = createSignTexture(`PIN ${pincode}`, '#161614', '#FAF8F4');
    pinSignMatRef.current.map = next;
    pinSignMatRef.current.needsUpdate = true;
    pinSignTexRef.current = next;
    old?.dispose();
  }, [pincode]);

  // Mood lighting update (Daylight vs Twilight)
  useEffect(() => {
    moodRef.current = activeMood;
    const isDay = activeMood === 'daylight';
    const bgHex = isDay ? 0xece7de : 0x121714;
    if (sceneRef.current) {
      sceneRef.current.background = new THREE.Color(bgHex);
      sceneRef.current.fog = new THREE.FogExp2(bgHex, isDay ? 0.028 : 0.042);
    }
    if (floorMatRef.current) floorMatRef.current.color.setHex(isDay ? 0xe7e1d7 : 0x151b18);
    if (plinthMatRef.current) {
      const old = plinthTexRef.current;
      const next = createPlinthTexture(activeMood);
      plinthMatRef.current.map = next;
      plinthMatRef.current.needsUpdate = true;
      plinthTexRef.current = next;
      old?.dispose();
    }
    if (keyLightRef.current) {
      keyLightRef.current.intensity = isDay ? 2.3 : 1.55;
    }
    if (hemiLightRef.current) {
      hemiLightRef.current.intensity = isDay ? 1.2 : 0.55;
    }
  }, [activeMood]);

  // Main Three.js scene mount
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
    } catch {
      setWebglError(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 720, container.clientHeight || 560);
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const scene = new THREE.Scene();
    const initDay = moodRef.current === 'daylight';
    const initBg = initDay ? 0xece7de : 0x121714;
    scene.background = new THREE.Color(initBg);
    scene.fog = new THREE.FogExp2(initBg, initDay ? 0.028 : 0.042);
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 560;
    const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 90);
    camera.position.copy(camTargetPosRef.current);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(camTargetLookRef.current);
    controls.enablePan = false;
    controls.enableZoom = true;
    controls.minDistance = 3.8;
    controls.maxDistance = 13.5;
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.update();

    const onControlStart = () => {
      cameraFollowRef.current = false;
      setUserOrbiting(true);
    };
    controls.addEventListener('start', onControlStart);

    // 3-point sunlit studio lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0xcabfae, initDay ? 1.2 : 0.55);
    scene.add(hemi);
    hemiLightRef.current = hemi;

    const key = new THREE.DirectionalLight(0xfff5e6, initDay ? 2.3 : 1.55);
    key.position.set(6.5, 11, 6.5);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 28;
    key.shadow.camera.left = -6.5;
    key.shadow.camera.right = 6.5;
    key.shadow.camera.top = 6.5;
    key.shadow.camera.bottom = -6.5;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    scene.add(key);
    keyLightRef.current = key;

    const rim = new THREE.DirectionalLight(0xfff8eb, 0.85);
    rim.position.set(-7, 5, -6);
    scene.add(rim);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    // Seamless cyclorama floor
    const floorMat = new THREE.MeshStandardMaterial({
      color: initDay ? 0xe7e1d7 : 0x151b18,
      roughness: 0.94,
      metalness: 0.02,
    });
    floorMatRef.current = floorMat;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(42, 64), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.26;
    floor.receiveShadow = true;
    scene.add(floor);

    // Sculptural City Island Plinth
    const plinthTex = createPlinthTexture(moodRef.current);
    plinthTex.anisotropy = maxAniso;
    plinthTexRef.current = plinthTex;

    const islandBase = new THREE.Mesh(
      new THREE.CylinderGeometry(4.45, 4.72, 0.28, 72),
      new THREE.MeshStandardMaterial({ color: 0xd9d2c5, roughness: 0.78, metalness: 0.04 })
    );
    islandBase.position.y = -0.14;
    islandBase.receiveShadow = true;
    scene.add(islandBase);

    const plinthMat = new THREE.MeshStandardMaterial({
      map: plinthTex,
      roughness: 0.68,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    plinthMatRef.current = plinthMat;
    const islandTop = new THREE.Mesh(new THREE.CircleGeometry(4.43, 72), plinthMat);
    islandTop.rotation.x = -Math.PI / 2;
    islandTop.position.y = 0.004;
    islandTop.receiveShadow = true;
    scene.add(islandTop);

    const brassRim = new THREE.Mesh(
      new THREE.TorusGeometry(4.45, 0.028, 14, 96),
      new THREE.MeshStandardMaterial({ color: 0xb88b4a, roughness: 0.25, metalness: 0.9 })
    );
    brassRim.rotation.x = Math.PI / 2;
    brassRim.position.y = 0.003;
    scene.add(brassRim);

    const shadowTex = createShadowTex();

    // Shared materials
    const hubMat = new THREE.MeshStandardMaterial({ color: 0x18211c, roughness: 0.65, metalness: 0.08 });
    const hubRoofMat = new THREE.MeshStandardMaterial({ color: 0x26362e, roughness: 0.52, metalness: 0.14 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc89b52, roughness: 0.24, metalness: 0.92 });
    const kraftMat = new THREE.MeshStandardMaterial({ color: 0xc9a882, roughness: 0.88, metalness: 0.02 });
    const stuccoMat = new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.84, metalness: 0.02 });
    const terracottaMat = new THREE.MeshStandardMaterial({ color: 0xc26d4f, roughness: 0.78, metalness: 0.04 });

    // =========================================================================
    // 1. LEFT: DELLIVERY TMS DISPATCH HUB
    // =========================================================================
    const hub = new THREE.Group();
    hub.position.set(-2.65, 0, 0.35);

    const hubBody = new THREE.Mesh(new THREE.BoxGeometry(1.48, 1.05, 1.24), hubMat);
    hubBody.position.y = 0.525;
    hubBody.castShadow = true;
    hubBody.receiveShadow = true;
    hub.add(hubBody);

    const hubRoof = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.14, 1.42), hubRoofMat);
    hubRoof.position.y = 1.12;
    hubRoof.castShadow = true;
    hub.add(hubRoof);

    // Sync Antenna + Beacon (lights up warm gold on Chapter 03 Write-back!)
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.48, 10), brassMat);
    mast.position.set(-0.46, 1.42, -0.25);
    hub.add(mast);

    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x1f513b,
      emissive: 0x1f513b,
      emissiveIntensity: 0.12,
      roughness: 0.25,
    });
    hubBeaconMatRef.current = beaconMat;
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 16), beaconMat);
    beacon.position.set(-0.46, 1.72, -0.25);
    hub.add(beacon);

    const bayDoor = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.62, 0.08), brassMat);
    bayDoor.position.set(0.32, 0.31, 0.62);
    hub.add(bayDoor);

    const hubSign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.18, 0.28),
      new THREE.MeshBasicMaterial({ map: createSignTexture('TMS HUB', '#1F513B', '#FAF8F4') })
    );
    hubSign.position.set(0, 0.84, 0.63);
    hub.add(hubSign);

    const miniBox1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.28), kraftMat);
    miniBox1.position.set(-0.46, 0.12, 0.86);
    miniBox1.castShadow = true;
    const miniBox2 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.22), kraftMat);
    miniBox2.position.set(-0.46, 0.33, 0.86);
    miniBox2.rotation.y = 0.35;
    hub.add(miniBox1, miniBox2);

    const hubShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.3, 1.9),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.65 })
    );
    hubShadow.rotation.x = -Math.PI / 2;
    hubShadow.position.y = 0.012;
    hub.add(hubShadow);
    scene.add(hub);

    // =========================================================================
    // 2. RIGHT-BACK: WRONG / OLD ADDRESS PIN (Terracotta Marker)
    // =========================================================================
    const wrongHome = new THREE.Group();
    wrongHome.position.set(1.9, 0, -1.65);

    const wrongBody = new THREE.Mesh(
      new THREE.BoxGeometry(1.05, 0.92, 0.92),
      new THREE.MeshStandardMaterial({ color: 0xe3dbd0, roughness: 0.9 })
    );
    wrongBody.position.y = 0.46;
    wrongBody.castShadow = true;
    wrongHome.add(wrongBody);

    const wrongRoof = new THREE.Mesh(
      new THREE.ConeGeometry(0.84, 0.46, 4),
      new THREE.MeshStandardMaterial({ color: 0x9b8f82, roughness: 0.85 })
    );
    wrongRoof.position.y = 1.15;
    wrongRoof.rotation.y = Math.PI / 4;
    wrongRoof.castShadow = true;
    wrongHome.add(wrongRoof);

    const wrongPin = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 16, 16),
      new THREE.MeshStandardMaterial({
        color: 0xc24d3a,
        emissive: 0xc24d3a,
        emissiveIntensity: 0.32,
        roughness: 0.35,
      })
    );
    wrongPin.position.set(0, 1.72, 0);
    wrongHome.add(wrongPin);
    scene.add(wrongHome);

    // =========================================================================
    // 3. RIGHT-FRONT: VERIFIED CUSTOMER DOORSTEP
    // =========================================================================
    const home = new THREE.Group();
    home.position.set(2.55, 0, 0.82);

    const homeBody = new THREE.Mesh(new THREE.BoxGeometry(1.36, 1.24, 1.12), stuccoMat);
    homeBody.position.y = 0.62;
    homeBody.castShadow = true;
    homeBody.receiveShadow = true;
    home.add(homeBody);

    const homeRoof = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.14, 1.32), terracottaMat);
    homeRoof.position.y = 1.31;
    homeRoof.castShadow = true;
    home.add(homeRoof);

    const door = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.62, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x1f513b, roughness: 0.6 })
    );
    door.position.set(-0.28, 0.31, 0.56);
    home.add(door);

    const awning = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.07, 0.34), brassMat);
    awning.position.set(-0.28, 0.7, 0.68);
    awning.rotation.x = 0.18;
    home.add(awning);

    const winMat = new THREE.MeshStandardMaterial({
      color: 0xf4dfaf,
      emissive: stageRef.current === 'delivered' ? 0xf5b963 : 0x3b4d42,
      emissiveIntensity: stageRef.current === 'delivered' ? 1.45 : 0.08,
      roughness: 0.25,
    });
    goodWinMatRef.current = winMat;
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.36, 0.05), winMat);
    win.position.set(0.3, 0.74, 0.56);
    home.add(win);

    const porchLight = new THREE.PointLight(0xffcb78, stageRef.current === 'delivered' ? 2.4 : 0, 5.5, 2);
    porchLight.position.set(0.15, 0.95, 1.25);
    home.add(porchLight);
    porchLightRef.current = porchLight;

    const pinSignTex = createSignTexture(`PIN ${pincode}`, '#161614', '#FAF8F4');
    pinSignTexRef.current = pinSignTex;
    const pinSignMat = new THREE.MeshBasicMaterial({ map: pinSignTex, side: THREE.DoubleSide });
    pinSignMatRef.current = pinSignMat;
    const pinSign = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.26), pinSignMat);
    pinSign.position.set(0, 1.62, 0);
    home.add(pinSign);

    const homeShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 1.85),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.6 })
    );
    homeShadow.rotation.x = -Math.PI / 2;
    homeShadow.position.y = 0.012;
    home.add(homeShadow);
    scene.add(home);

    // Sculptural cypress trees
    const addTree = (x: number, z: number, scale = 1) => {
      const t = new THREE.Group();
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.065, 0.36, 8),
        new THREE.MeshStandardMaterial({ color: 0x6b5340, roughness: 0.9 })
      );
      trunk.position.y = 0.18;
      const canopy = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 0.82, 12),
        new THREE.MeshStandardMaterial({ color: 0x2d5a43, roughness: 0.82 })
      );
      canopy.position.y = 0.64;
      canopy.castShadow = true;
      t.add(trunk, canopy);
      t.position.set(x, 0, z);
      t.scale.setScalar(scale);
      scene.add(t);
    };
    addTree(-3.1, -1.35, 1.05);
    addTree(-1.1, -2.25, 0.85);
    addTree(0.45, 2.35, 0.9);
    addTree(3.45, -0.55, 0.82);

    // =========================================================================
    // 4. ROUTES + DATA SYNC PULSE ORB (travels Hub → Van on write-back!)
    // =========================================================================
    const mainCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.8, 0.04, 0.85),
      new THREE.Vector3(-0.7, 0.04, 1.25),
      new THREE.Vector3(0.65, 0.04, 0.95),
      new THREE.Vector3(1.85, 0.04, 1.15),
    ]);

    const roadBed = new THREE.Mesh(
      new THREE.TubeGeometry(mainCurve, 64, 0.24, 6, false),
      new THREE.MeshStandardMaterial({ color: 0xd0c9bc, roughness: 0.95, metalness: 0.02 })
    );
    roadBed.scale.y = 0.14;
    roadBed.position.y = 0.015;
    roadBed.receiveShadow = true;
    scene.add(roadBed);

    const routeMat = new THREE.MeshStandardMaterial({
      color: 0xc24d3a,
      emissive: 0xc24d3a,
      emissiveIntensity: 0.16,
      roughness: 0.35,
      metalness: 0.2,
    });
    routeMatRef.current = routeMat;
    const routeLine = new THREE.Mesh(new THREE.TubeGeometry(mainCurve, 72, 0.048, 8, false), routeMat);
    routeLine.position.y = 0.03;
    scene.add(routeLine);

    // Elevated reroute arc linking wrong house → verified house
    const rerouteArc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.9, 1.25, -1.65),
      new THREE.Vector3(2.25, 2.35, -0.45),
      new THREE.Vector3(2.55, 1.38, 0.82),
    ]);
    const rerouteMat = new THREE.MeshStandardMaterial({
      color: 0xb47b38,
      emissive: 0xb47b38,
      emissiveIntensity: 0.0,
      roughness: 0.3,
      metalness: 0.5,
      transparent: true,
      opacity: 0.35,
    });
    rerouteMatRef.current = rerouteMat;
    const rerouteTube = new THREE.Mesh(new THREE.TubeGeometry(rerouteArc, 40, 0.028, 8, false), rerouteMat);
    scene.add(rerouteTube);

    // Glowing packet orb traveling along road during idempotent write-back
    const packetOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 14, 14),
      new THREE.MeshStandardMaterial({
        color: 0xf4c472,
        emissive: 0xf4c472,
        emissiveIntensity: 1.5,
        roughness: 0.2,
      })
    );
    packetOrb.visible = false;
    scene.add(packetOrb);

    // =========================================================================
    // 5. COMPOSITE 3D ELECTRIC DELIVERY VAN
    // =========================================================================
    const van = new THREE.Group();
    const cargo = new THREE.Mesh(
      new THREE.BoxGeometry(0.76, 0.56, 0.52),
      new THREE.MeshStandardMaterial({ color: 0x1f513b, roughness: 0.38, metalness: 0.18 })
    );
    cargo.position.set(-0.14, 0.42, 0);
    cargo.castShadow = true;
    van.add(cargo);

    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.44, 0.48),
      new THREE.MeshStandardMaterial({ color: 0xfaf8f4, roughness: 0.32, metalness: 0.08 })
    );
    cab.position.set(0.36, 0.36, 0);
    cab.castShadow = true;
    van.add(cab);

    const windshield = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.24, 0.4),
      new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.12, metalness: 0.8 })
    );
    windshield.position.set(0.56, 0.42, 0);
    van.add(windshield);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.05, 0.54), brassMat);
    stripe.position.set(-0.14, 0.34, 0);
    van.add(stripe);

    const wheelGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.08, 16);
    wheelGeo.rotateX(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1c1c1a, roughness: 0.8 });
    [
      [-0.32, 0.26],
      [-0.32, -0.26],
      [0.34, 0.26],
      [0.34, -0.26],
    ].forEach(([wx, wz]) => {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(wx, 0.11, wz);
      w.castShadow = true;
      van.add(w);
    });
    scene.add(van);

    // =========================================================================
    // 6. HERO PARCEL
    // =========================================================================
    const parcel = new THREE.Group();
    const pBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.34), kraftMat);
    pBox.castShadow = true;
    const pStrap = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.33, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x1f513b, roughness: 0.85 })
    );
    parcel.add(pBox, pStrap);
    scene.add(parcel);

    // =========================================================================
    // 7. FLOATING 3D WHATSAPP RESCUE SPEECH BUBBLE
    // =========================================================================
    const bubbleTex = createBubbleTexture(stageRef.current, langRef.current, awb, brand);
    bubbleTex.anisotropy = maxAniso;
    bubbleTexRef.current = bubbleTex;
    const bubbleMat = new THREE.MeshBasicMaterial({
      map: bubbleTex,
      transparent: true,
      side: THREE.DoubleSide,
    });
    bubbleMatRef.current = bubbleMat;
    const bubblePlane = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.48), bubbleMat);
    bubblePlane.position.set(0.15, 2.55, 0.2);
    scene.add(bubblePlane);

    if (!isSoftwareGl) renderer.compile(scene, camera);

    // Animation loop
    let vanT = 0.16;
    let parcelT = 0;
    let orbT = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let frameId = 0;
    let disposed = false;
    const tangent = new THREE.Vector3();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || !gl.fenceSync) {
        frameId = window.setTimeout(cb, 100);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) frameId = window.setTimeout(poll, 6);
        else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    }

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      const s = stageRef.current;

      // Smooth directed camera glide toward active chapter waypoint (yields when user drags)
      if (cameraFollowRef.current) {
        const lerpRate = 1 - Math.exp(-3.4 * dt);
        camera.position.lerp(camTargetPosRef.current, lerpRate);
        controls.target.lerp(camTargetLookRef.current, lerpRate);
      }

      // Move electric delivery van according to story chapter
      const targetVanT =
        s === 'failed'
          ? 0.14
          : s === 'chat'
            ? 0.42
            : s === 'reroute'
              ? 0.62
              : s === 'writeback'
                ? 0.78
                : 0.96;
      vanT = THREE.MathUtils.damp(vanT, targetVanT, 2.6, dt);
      mainCurve.getPointAt(THREE.MathUtils.clamp(vanT, 0, 1), van.position);
      mainCurve.getTangentAt(THREE.MathUtils.clamp(vanT, 0, 1), tangent);
      van.rotation.y = Math.atan2(-tangent.z, tangent.x);
      van.position.y = 0.015 + Math.sin(elapsed * 6) * 0.012;

      // Parcel storytelling position
      if (s === 'reroute') {
        parcelT = (parcelT + dt * 0.42) % 1;
        rerouteArc.getPointAt(parcelT, parcel.position);
        parcel.rotation.y += dt * 1.4;
      } else if (s === 'delivered') {
        parcel.position.x = THREE.MathUtils.damp(parcel.position.x, 2.18, 4.5, dt);
        parcel.position.z = THREE.MathUtils.damp(parcel.position.z, 1.56, 4.5, dt);
        parcel.position.y = THREE.MathUtils.damp(parcel.position.y, 0.16, 4.5, dt);
        parcel.rotation.y = THREE.MathUtils.damp(parcel.rotation.y, 0.25, 4, dt);
      } else {
        parcel.position.x = THREE.MathUtils.damp(parcel.position.x, van.position.x, 5, dt);
        parcel.position.z = THREE.MathUtils.damp(parcel.position.z, van.position.z, 5, dt);
        parcel.position.y = 0.92 + Math.sin(elapsed * 2.5) * 0.07;
        parcel.rotation.y += dt * 0.65;
      }

      // Data packet orb races from TMS Hub along the route on write-back chapter
      if (s === 'writeback') {
        packetOrb.visible = true;
        orbT = (orbT + dt * 0.65) % 1;
        mainCurve.getPointAt(orbT, packetOrb.position);
        packetOrb.position.y += 0.22;
      } else {
        packetOrb.visible = false;
      }

      // Pulse hub beacon during write-back sync
      if (s === 'writeback') {
        beacon.scale.setScalar(1.1 + Math.sin(elapsed * 6) * 0.22);
      } else {
        beacon.scale.setScalar(0.85);
      }

      // Billboard bubble & keep verified house PIN sign legible from any angle
      bubblePlane.position.y = 2.52 + Math.sin(elapsed * 1.8) * 0.07;
      bubblePlane.lookAt(camera.position);
      pinSign.lookAt(camera.position);

      // Pulse wrong-address marker on failed stage
      wrongPin.scale.setScalar(s === 'failed' ? 1.2 + Math.sin(elapsed * 4.5) * 0.14 : 0.78);

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    const onResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 560;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material?.dispose();
        }
      });
      plinthTexRef.current?.dispose();
      bubbleTexRef.current?.dispose();
      pinSignTexRef.current?.dispose();
      shadowTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, []);

  const isDay = activeMood === 'daylight';
  const toggleMood = () => {
    const next: StudioMood = isDay ? 'twilight' : 'daylight';
    if (onMoodChange) onMoodChange(next);
    else setInternalMood(next);
  };

  const reframeCamera = () => {
    const preset = CAMERA_PRESETS[stage];
    camTargetPosRef.current.set(...preset.pos);
    camTargetLookRef.current.set(...preset.target);
    cameraFollowRef.current = true;
    setUserOrbiting(false);
  };

  if (webglError) {
    return (
      <div
        className={`relative ${fillContainer ? 'h-full min-h-[380px]' : 'h-[540px]'} w-full overflow-hidden rounded-2xl bg-[#ECE7DE] flex items-center justify-center border border-[#DFD9CD]`}
      >
        <div className="text-center px-6">
          <p className="font-display text-2xl font-medium text-[#161614]">3D Rescue Story Unavailable</p>
          <p className="text-[#66635B] text-sm mt-2">WebGL is disabled in this browser.</p>
          <p className="font-mono text-xs text-[#1F513B] mt-4">
            AWB {awb} · {brand} · ₹{codAmount}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative ${
        fillContainer ? 'h-full min-h-[380px]' : 'h-[540px] lg:h-[600px]'
      } w-full overflow-hidden rounded-2xl border transition-colors duration-300 ${
        isDay ? 'bg-[#ECE7DE] border-[#DFD9CD]' : 'bg-[#121714] border-[#26302A]'
      }`}
    >
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="Interactive 3D Dellivery NDR Rescue diorama driven by the active story chapter"
      />

      {/* Minimal Chapter Stamp (Top-Left) */}
      <div className="pointer-events-none absolute top-5 left-5 z-10">
        <p className={`font-mono text-[11px] tracking-wider ${isDay ? 'text-[#1F513B]' : 'text-[#D4AF6A]'}`}>
          CH {STAGE_TAG[stage].num} · {STAGE_TAG[stage].title.toUpperCase()}
        </p>
        <p className={`text-[11px] mt-0.5 ${isDay ? 'text-[#66635B]' : 'text-[#A6B0AA]'}`}>
          {brand} · {city} {pincode} · ₹{codAmount} COD
        </p>
      </div>

      {/* Quiet Utility Corner (Top-Right): Reframe + Daylight/Twilight */}
      <div className="absolute top-4 right-4 z-10 flex items-center gap-1.5">
        {userOrbiting && (
          <button
            type="button"
            onClick={reframeCamera}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-full border transition-colors cursor-pointer whitespace-nowrap ${
              isDay
                ? 'bg-[#FAF8F4] border-[#D8D1C4] text-[#161614] hover:bg-white'
                : 'bg-[#18211C] border-white/15 text-[#F7F5F0] hover:bg-[#222D27]'
            }`}
          >
            <RotateCcw className="w-3 h-3" />
            Follow story
          </button>
        )}
        <button
          type="button"
          onClick={toggleMood}
          className={`inline-flex items-center justify-center p-2 rounded-full border transition-colors cursor-pointer ${
            isDay
              ? 'bg-[#FAF8F4] border-[#D8D1C4] text-[#161614] hover:bg-white'
              : 'bg-[#18211C] border-white/15 text-[#F7F5F0] hover:bg-[#222D27]'
          }`}
          title="Switch Daylight / Twilight"
          aria-label="Switch Daylight or Twilight lighting"
        >
          {isDay ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Quiet Drag Hint (Bottom-Left) */}
      <div className="pointer-events-none absolute bottom-4 left-5 z-10">
        <p className={`text-[11px] font-mono ${isDay ? 'text-[#736E64]' : 'text-[#8F9A93]'}`}>
          Drag to orbit · Scroll to advance story
        </p>
      </div>
    </div>
  );
}
