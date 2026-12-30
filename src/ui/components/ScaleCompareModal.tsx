import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { Box, Image as ImageIcon, RefreshCw, Ruler, User, Video, X } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { AssetFileInfo, AssetItem } from '../../shared/types.js';
import { base64ToArrayBuffer, callAppTool } from '../bridge.js';
import { loadGltfFromBuffer } from '../utils/gltfSafeLoader.js';

interface Props {
  app: App;
  assets: AssetItem[];
  onClose: () => void;
}

interface Compare3DMetric {
  id: string;
  name: string;
  fileName: string;
  dims: string;
}

interface LoadedCompare3DItem {
  asset: AssetItem;
  file: AssetFileInfo;
  obj: THREE.Object3D;
  size: THREE.Vector3;
  box: THREE.Box3;
  dimsLabel: string;
  anchorPos: THREE.Vector3;
}

interface ProjectedCompareLabel {
  id: string;
  name: string;
  dims: string;
  isHuman?: boolean;
  x: number;
  y: number;
  visible: boolean;
}

interface Compare2DEntry {
  id: string;
  name: string;
  fileName: string;
  src: string;
  frameW: number;
  frameH: number;
  isSheet: boolean;
  cols: number;
  rows: number;
  pixelated: boolean;
}

function pickBest3DFile(asset: AssetItem): AssetFileInfo | undefined {
  // Prefer deliverable gameplay .glb over multi-item showcase diorama for true 1:1 scale comparison!
  const deliv = asset.files.find(
    (f) => f.kind === 'model3d' && f.role === 'deliverable' && !/(showcase|diorama)/i.test(f.name),
  );
  if (deliv) return deliv;
  return (
    asset.files.find((f) => f.relPath === asset.preview3dFile && f.kind === 'model3d') ||
    asset.files.find((f) => f.kind === 'model3d')
  );
}

function pickBest2DFile(asset: AssetItem): AssetFileInfo | undefined {
  const staticDeliv = asset.files.find(
    (f) => f.role === 'deliverable' && f.kind === 'image' && !asset.spriteMap?.[f.relPath]?.enabled,
  );
  if (staticDeliv) return staticDeliv;
  const anyDeliv = asset.files.find((f) => f.role === 'deliverable' && f.kind === 'image');
  if (anyDeliv) return anyDeliv;
  return (
    asset.files.find((f) => f.relPath === asset.previewFile && f.kind === 'image') ||
    asset.files.find((f) => f.kind === 'image')
  );
}

function createHumanRefSilhouette(): THREE.Group {
  const grp = new THREE.Group();
  grp.name = '__human_ref_175cm__';
  const mat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.34,
    roughness: 0.5,
    metalness: 0.1,
  });
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 12), mat);
  head.position.set(0, 1.635, 0);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.52, 8, 12), mat);
  torso.position.set(0, 1.15, 0);
  const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.05, 0.82, 10), mat);
  legL.position.set(-0.09, 0.41, 0);
  const legR = legL.clone();
  legR.position.x = 0.09;
  const rulerLineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-0.28, 1.75, 0),
    new THREE.Vector3(0.28, 1.75, 0),
  ]);
  const rulerLine = new THREE.Line(
    rulerLineGeo,
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 }),
  );
  grp.add(head, torso, legL, legR, rulerLine);
  return grp;
}

export const ScaleCompareModal: React.FC<Props> = ({ app, assets, onClose }) => {
  const candidates3d = useMemo(
    () =>
      assets
        .map((a) => ({ asset: a, file: pickBest3DFile(a) }))
        .filter((x): x is { asset: AssetItem; file: AssetFileInfo } => Boolean(x.file)),
    [assets],
  );
  const candidates2d = useMemo(
    () =>
      assets
        .map((a) => ({ asset: a, file: pickBest2DFile(a) }))
        .filter((x): x is { asset: AssetItem; file: AssetFileInfo } => Boolean(x.file)),
    [assets],
  );

  const [mode, setMode] = useState<'3d' | '2d'>(() => (candidates3d.length >= 2 ? '3d' : '2d'));
  const [showHumanRef, setShowHumanRef] = useState(true);
  const [ortho3d, setOrtho3d] = useState(false);
  const [loading3d, setLoading3d] = useState(false);
  const [metrics3d, setMetrics3d] = useState<Compare3DMetric[]>([]);
  const [gridUnitLabel, setGridUnitLabel] = useState<string>('1 米');
  const [projected3dLabels, setProjected3dLabels] = useState<ProjectedCompareLabel[]>([]);

  const [entries2d, setEntries2d] = useState<Compare2DEntry[]>([]);
  const [loading2d, setLoading2d] = useState(false);
  const [zoom2d, setZoom2d] = useState<number>(4);
  const [pixelated2d, setPixelated2d] = useState(true);
  const [bg2d, setBg2d] = useState<'checker' | 'dark'>('checker');

  const stage3dRef = useRef<HTMLDivElement>(null);
  const humanRefObj = useRef<THREE.Group | null>(null);
  const showHumanRefVal = useRef<boolean>(showHumanRef);
  const reframeLayoutRef = useRef<((includeHuman: boolean) => void) | null>(null);
  const perspRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoRef = useRef<THREE.OrthographicCamera | null>(null);
  const activeCamRef = useRef<THREE.Camera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const orthoHalfHRef = useRef<number>(2.4);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    showHumanRefVal.current = showHumanRef;
    if (reframeLayoutRef.current) {
      reframeLayoutRef.current(showHumanRef);
    } else if (humanRefObj.current) {
      humanRefObj.current.visible = showHumanRef;
    }
  }, [showHumanRef]);

  useEffect(() => {
    const persp = perspRef.current;
    const ortho = orthoRef.current;
    const ctrl = controlsRef.current;
    const el = stage3dRef.current;
    if (!persp || !ortho || !ctrl || !el) return;
    const aspect = (el.clientWidth || 720) / Math.max(1, el.clientHeight || 420);

    if (ortho3d) {
      const dist = Math.max(0.5, persp.position.distanceTo(ctrl.target));
      const hh = Math.max(0.5, dist * Math.tan(THREE.MathUtils.degToRad(persp.fov / 2)));
      orthoHalfHRef.current = hh;
      ortho.left = -hh * aspect;
      ortho.right = hh * aspect;
      ortho.top = hh;
      ortho.bottom = -hh;
      ortho.zoom = 1;
      ortho.position.copy(persp.position);
      ortho.lookAt(ctrl.target);
      ortho.updateProjectionMatrix();
      activeCamRef.current = ortho;
      ctrl.object = ortho;
      ctrl.update();
    } else {
      const effHalfH = orthoHalfHRef.current / Math.max(0.1, ortho.zoom);
      const nextDist = Math.max(0.6, effHalfH / Math.tan(THREE.MathUtils.degToRad(persp.fov / 2)));
      const dir = ortho.position.clone().sub(ctrl.target).normalize();
      persp.position.copy(ctrl.target).addScaledVector(dir, nextDist);
      persp.aspect = aspect;
      persp.updateProjectionMatrix();
      activeCamRef.current = persp;
      ctrl.object = persp;
      ctrl.update();
    }
  }, [ortho3d]);

  // 3D True 1:1 Metric Lineup Renderer
  useEffect(() => {
    if (mode !== '3d') return;
    const el = stage3dRef.current;
    if (!el || candidates3d.length === 0) return;

    let cancelled = false;
    let rafId = 0;
    setLoading3d(true);
    setMetrics3d([]);
    setProjected3dLabels([]);
    setOrtho3d(false);

    const w = el.clientWidth || 720;
    const h = el.clientHeight || 420;
    const aspect = w / Math.max(1, h);

    const scene = new THREE.Scene();
    const persp = new THREE.PerspectiveCamera(40, aspect, 0.02, 500);
    const ortho = new THREE.OrthographicCamera(-2.4 * aspect, 2.4 * aspect, 2.4, -2.4, -100, 500);
    perspRef.current = persp;
    orthoRef.current = ortho;
    activeCamRef.current = persp;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const controls = new OrbitControls(persp, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controlsRef.current = controls;

    scene.add(new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.0));
    const key = new THREE.DirectionalLight(0xffffff, 1.85);
    key.position.set(6, 10, 8);
    const fill = new THREE.DirectionalLight(0x93c5fd, 0.75);
    fill.position.set(-6, 5, -4);
    scene.add(key, fill);

    const gridGroup = new THREE.Group();
    scene.add(gridGroup);

    const loadedItems: LoadedCompare3DItem[] = [];
    let humanAnchorPos = new THREE.Vector3(0, 1.84, 0);

    const applyLineupLayout = (includeHuman: boolean) => {
      const human = humanRefObj.current;
      const maxModelX = Math.max(...loadedItems.map((l) => l.size.x), 0.08);
      const maxModelY = Math.max(...loadedItems.map((l) => l.size.y), 0.05);
      const maxModelZ = Math.max(...loadedItems.map((l) => l.size.z), 0.05);

      const minSlotX = includeHuman ? 0.25 : Math.max(0.06, maxModelX * 0.35);
      const gap = Math.max(
        includeHuman ? 0.25 : 0.06,
        Math.min(1.2, (includeHuman ? Math.max(maxModelX, 0.5) : maxModelX) * 0.28),
      );
      const humanWidth = 0.5;
      const modelsSpan = loadedItems.reduce((acc, l) => acc + Math.max(minSlotX, l.size.x), 0);
      const gapsCount = Math.max(0, loadedItems.length - 1) + (includeHuman ? 1 : 0);
      const totalWidth = (includeHuman ? humanWidth : 0) + modelsSpan + gapsCount * gap;

      let cursorX = -totalWidth / 2;

      if (human) {
        human.visible = includeHuman;
        if (includeHuman) {
          const hx = cursorX + humanWidth / 2;
          human.position.set(hx, 0, 0);
          humanAnchorPos.set(hx, 1.84, 0);
          cursorX += humanWidth + gap;
        }
      }

      let maxHeight = includeHuman ? Math.max(1.75, maxModelY) : maxModelY;

      for (const entry of loadedItems) {
        const wX = Math.max(minSlotX, entry.size.x);
        const slotCenterX = cursorX + wX / 2;
        const center = new THREE.Vector3();
        entry.box.getCenter(center);
        entry.obj.position.set(slotCenterX - center.x, -entry.box.min.y, -center.z);
        entry.obj.updateMatrixWorld(true);
        const labelLift = Math.max(0.04, maxHeight * 0.06);
        entry.anchorPos.set(slotCenterX, entry.size.y + labelLift, 0);
        cursorX += wX + gap;
      }

      // Rebuild proportional metric ground grid (0.1m for tiny items without human, 1m otherwise)
      while (gridGroup.children.length > 0) {
        const ch = gridGroup.children[0];
        gridGroup.remove(ch);
        if ((ch as THREE.GridHelper).geometry) (ch as THREE.GridHelper).geometry.dispose();
      }
      const span = Math.max(totalWidth, maxHeight, maxModelZ, includeHuman ? 1.8 : 0.16);
      const useSubMeter = !includeHuman && span < 0.85;
      const cellMeters = useSubMeter ? 0.1 : 1;
      setGridUnitLabel(useSubMeter ? '0.1 米 (10cm)' : '1 米');
      const gridDivs = Math.max(8, Math.min(40, Math.ceil((span * 1.8) / cellMeters / 2) * 2));
      const grid = new THREE.GridHelper(gridDivs * cellMeters, gridDivs, 0x64748b, 0x334155);
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = 0.34;
      gridGroup.add(grid);

      const curAspect = (el.clientWidth || 720) / Math.max(1, el.clientHeight || 420);
      persp.near = Math.max(0.002, Math.min(0.02, span * 0.005));
      persp.far = Math.max(500, span * 40);
      persp.aspect = curAspect;
      persp.updateProjectionMatrix();

      const targetY = Math.max(0.03, maxHeight * 0.44);
      const camDist = Math.max(0.28, span * 1.45);
      persp.position.set(0, targetY + span * 0.36, camDist);

      const nextOrthoHalfH = Math.max(0.12, camDist * Math.tan(THREE.MathUtils.degToRad(persp.fov / 2)));
      orthoHalfHRef.current = nextOrthoHalfH;
      ortho.left = -nextOrthoHalfH * curAspect;
      ortho.right = nextOrthoHalfH * curAspect;
      ortho.top = nextOrthoHalfH;
      ortho.bottom = -nextOrthoHalfH;
      ortho.zoom = 1;
      ortho.position.copy(persp.position);
      ortho.lookAt(0, targetY, 0);
      ortho.updateProjectionMatrix();

      controls.target.set(0, targetY, 0);
      controls.update();
    };
    reframeLayoutRef.current = applyLineupLayout;

    const loadAll3D = async () => {
      const metricList: Compare3DMetric[] = [];
      for (const item of candidates3d) {
        try {
          const data = await callAppTool<{ base64?: string; text?: string }>(app, 'app_read_file_data', {
            assetId: item.asset.id,
            relPath: item.file.relPath,
            asText: item.file.ext === '.obj',
          });
          if (cancelled) return;
          let obj: THREE.Object3D;
          if (item.file.ext === '.glb' || item.file.ext === '.gltf') {
            if (!data.base64) continue;
            const gltf = await loadGltfFromBuffer(base64ToArrayBuffer(data.base64));
            obj = gltf.scene;
          } else if (item.file.ext === '.obj') {
            obj = new OBJLoader().parse(data.text || '');
          } else {
            if (!data.base64) continue;
            const geo = new STLLoader().parse(base64ToArrayBuffer(data.base64));
            geo.computeVertexNormals();
            obj = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45 }));
          }
          obj.position.set(0, 0, 0);
          obj.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(obj);
          const size = new THREE.Vector3();
          box.getSize(size);
          const f = (n: number) => (n >= 10 ? n.toFixed(1) : n.toFixed(2));
          const dimsLabel = `${f(size.x)}×${f(size.z)}×${f(size.y)} m`;
          scene.add(obj);
          loadedItems.push({
            asset: item.asset,
            file: item.file,
            obj,
            size,
            box,
            dimsLabel,
            anchorPos: new THREE.Vector3(),
          });
          metricList.push({
            id: item.asset.id,
            name: item.asset.name,
            fileName: item.file.name,
            dims: dimsLabel,
          });
        } catch {
          // ignore individual load error
        }
      }
      if (cancelled) return;

      const human = createHumanRefSilhouette();
      scene.add(human);
      humanRefObj.current = human;

      applyLineupLayout(showHumanRefVal.current);
      setMetrics3d(metricList);
      setLoading3d(false);
    };

    void loadAll3D();

    const tmpProj = new THREE.Vector3();
    let labelFrame = 0;

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      controls.update();
      const activeCam = activeCamRef.current || persp;
      renderer.render(scene, activeCam);

      labelFrame += 1;
      if (labelFrame % 3 === 0 && loadedItems.length > 0) {
        const vw = el.clientWidth || 1;
        const vh = el.clientHeight || 1;
        const nextLabels: ProjectedCompareLabel[] = [];
        if (showHumanRefVal.current && humanRefObj.current?.visible) {
          tmpProj.copy(humanAnchorPos).project(activeCam);
          nextLabels.push({
            id: '__human_ref__',
            name: '人形参考',
            dims: '1.75 m',
            isHuman: true,
            x: Math.round((tmpProj.x * 0.5 + 0.5) * vw),
            y: Math.round((-tmpProj.y * 0.5 + 0.5) * vh),
            visible: tmpProj.z >= -1 && tmpProj.z <= 1,
          });
        }
        for (const item of loadedItems) {
          tmpProj.copy(item.anchorPos).project(activeCam);
          nextLabels.push({
            id: item.asset.id,
            name: item.asset.name,
            dims: item.dimsLabel,
            x: Math.round((tmpProj.x * 0.5 + 0.5) * vw),
            y: Math.round((-tmpProj.y * 0.5 + 0.5) * vh),
            visible: tmpProj.z >= -1 && tmpProj.z <= 1,
          });
        }
        setProjected3dLabels(nextLabels);
      }
    };
    tick();

    const ro = new ResizeObserver(() => {
      const nw = el.clientWidth;
      const nh = el.clientHeight;
      if (nw > 20 && nh > 20) {
        const na = nw / nh;
        persp.aspect = na;
        persp.updateProjectionMatrix();
        const hh = orthoHalfHRef.current;
        ortho.left = -hh * na;
        ortho.right = hh * na;
        ortho.top = hh;
        ortho.bottom = -hh;
        ortho.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      }
    });
    ro.observe(el);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      humanRefObj.current = null;
      reframeLayoutRef.current = null;
    };
  }, [app, mode, candidates3d]);

  // 2D / Pixel Unified Scale Lineup Loader
  useEffect(() => {
    if (mode !== '2d') return;
    let cancelled = false;
    setLoading2d(true);

    const loadAll2D = async () => {
      const out: Compare2DEntry[] = [];
      for (const item of candidates2d) {
        try {
          const data = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
            assetId: item.asset.id,
            relPath: item.file.relPath,
          });
          if (cancelled || !data.base64) continue;
          const dataUrl = `data:${data.mimeType};base64,${data.base64}`;
          const im = await new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('load fail'));
            img.src = dataUrl;
          });
          if (cancelled) return;
          const cfg = item.asset.spriteMap?.[item.file.relPath];
          const isSheet = Boolean(cfg?.enabled && (cfg.cols > 1 || cfg.rows > 1));
          const cols = isSheet ? Math.max(1, cfg!.cols) : 1;
          const rows = isSheet ? Math.max(1, cfg!.rows) : 1;
          const fw = Math.max(1, Math.floor(im.naturalWidth / cols));
          const fh = Math.max(1, Math.floor(im.naturalHeight / rows));

          let frameSrc = dataUrl;
          if (isSheet) {
            const c = document.createElement('canvas');
            c.width = fw;
            c.height = fh;
            const ctx = c.getContext('2d');
            if (ctx) {
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(im, 0, 0, fw, fh, 0, 0, fw, fh);
              frameSrc = c.toDataURL('image/png');
            }
          }

          out.push({
            id: item.asset.id,
            name: item.asset.name,
            fileName: item.file.name,
            src: frameSrc,
            frameW: fw,
            frameH: fh,
            isSheet,
            cols,
            rows,
            pixelated: item.asset.category === 'pixel' || Math.max(fw, fh) <= 128,
          });
        } catch {
          // ignore
        }
      }
      if (!cancelled) {
        setEntries2d(out);
        const maxDim = Math.max(...out.map((e) => Math.max(e.frameW, e.frameH)), 64);
        if (maxDim <= 48) setZoom2d(6);
        else if (maxDim <= 96) setZoom2d(4);
        else if (maxDim <= 180) setZoom2d(2);
        else setZoom2d(1);
        setLoading2d(false);
      }
    };

    void loadAll2D();
    return () => {
      cancelled = true;
    };
  }, [app, mode, candidates2d]);

  return (
    <div className="lightbox-backdrop" onClick={onClose}>
      <div className="lightbox-shell" style={{ maxWidth: 1180, height: '86vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Ruler size={16} style={{ color: 'var(--accent-text)' }} />
            <span style={{ fontSize: 15, fontWeight: 600 }}>1:1 真实比例同台比对（{assets.length} 项）</span>
            {candidates3d.length >= 2 && candidates2d.length >= 2 && (
              <div className="segmented-toggle">
                <button
                  type="button"
                  className={`seg-btn seg-btn-text ${mode === '3d' ? 'active' : ''}`}
                  onClick={() => setMode('3d')}
                >
                  <Box size={11} /> 3D 米制同台
                </button>
                <button
                  type="button"
                  className={`seg-btn seg-btn-text ${mode === '2d' ? 'active' : ''}`}
                  onClick={() => setMode('2d')}
                >
                  <ImageIcon size={11} /> 2D 像素同比例
                </button>
              </div>
            )}
          </div>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose} title="关闭同台比对 (Esc)">
            <X size={15} />
          </button>
        </div>

        <div className="lightbox-body">
          {mode === '3d' ? (
            <div className="preview-stage-card fullscreen">
              <div className="preview-stage-surface bg-dark" style={{ cursor: 'grab' }}>
                <div ref={stage3dRef} style={{ width: '100%', height: '100%' }} />
                {projected3dLabels.map((lbl) =>
                  lbl.visible ? (
                    <div
                      key={lbl.id}
                      className={`compare-3d-tag ${lbl.isHuman ? 'is-human' : ''}`}
                      style={{ left: `${lbl.x}px`, top: `${lbl.y}px` }}
                    >
                      <strong>{lbl.name}</strong>
                      <span>{lbl.dims}</span>
                    </div>
                  ) : null,
                )}
                {loading3d && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      fontSize: 12.5,
                      color: 'rgba(255,255,255,0.78)',
                      pointerEvents: 'none',
                    }}
                  >
                    <RefreshCw size={15} style={{ animation: 'spin 1s linear infinite' }} />
                    正在按 1:1 真实米制载入 {candidates3d.length} 个 3D 模型...
                  </div>
                )}
                <div className="stage-info-pill">
                  真实 1:1 世界比例（1 格 = {gridUnitLabel} · 严禁缩放归一化） · 左键旋转 / 滚轮缩放 / 右键平移
                </div>
              </div>

              {metrics3d.length > 0 && (
                <div className="stage-adaptive-bar">
                  <div className="pill-scroll" style={{ width: '100%' }}>
                    {showHumanRef && (
                      <span className="mini-tag" style={{ color: '#38bdf8', borderColor: 'rgba(56,189,248,0.4)', maxWidth: 'none' }}>
                        人形参考标尺: 1.75 m
                      </span>
                    )}
                    {metrics3d.map((m) => (
                      <span key={m.id} className="mini-tag" style={{ maxWidth: 'none' }}>
                        <strong>{m.name}</strong>: {m.dims}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="stage-toolbar stage-toolbar-nowrap">
                <div className="stage-scroll-row">
                  <button
                    type="button"
                    className={`btn btn-sm ${showHumanRef ? 'btn-primary' : ''}`}
                    onClick={() => setShowHumanRef((v) => !v)}
                  >
                    <User size={11.5} /> 1.75m 人形参考
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${ortho3d ? 'btn-primary' : ''}`}
                    onClick={() => setOrtho3d((v) => !v)}
                  >
                    <Video size={11.5} /> {ortho3d ? '正交无畸变' : '透视视角'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="preview-stage-card fullscreen">
              <div
                className={`preview-stage-surface ${bg2d === 'checker' ? 'bg-checker' : 'bg-dark'}`}
                style={{ overflow: 'auto', alignItems: 'flex-end', justifyContent: 'center', padding: 24, gap: 28 }}
              >
                {loading2d ? (
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', alignSelf: 'center' }}>
                    正在载入 2D 贴图并统一像素比例...
                  </span>
                ) : entries2d.length === 0 ? (
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', alignSelf: 'center' }}>
                    所选素材中没有可同台比对的图片或 3D 模型。
                  </span>
                ) : (
                  entries2d.map((e) => (
                    <div key={e.id} className="compare-2d-slot">
                      <img
                        src={e.src}
                        alt={e.name}
                        className={pixelated2d ? 'pixelated' : ''}
                        style={{
                          width: `${Math.round(e.frameW * zoom2d)}px`,
                          height: `${Math.round(e.frameH * zoom2d)}px`,
                          objectFit: 'contain',
                          display: 'block',
                        }}
                      />
                      <div className="compare-2d-caption">
                        <strong>{e.name}</strong>
                        <span>
                          {e.frameW}×{e.frameH}px{e.isSheet ? ` (首帧 · ${e.cols}×${e.rows})` : ''}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="stage-toolbar stage-toolbar-nowrap">
                <div className="stage-scroll-row">
                  <span className="zone-label">统一像素倍率：</span>
                  {[1, 2, 3, 4, 6, 8].map((z) => (
                    <button
                      key={z}
                      type="button"
                      className={`btn btn-sm ${zoom2d === z ? 'btn-primary' : ''}`}
                      onClick={() => setZoom2d(z)}
                    >
                      {z}×
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`btn btn-sm ${pixelated2d ? 'btn-primary' : ''}`}
                    onClick={() => setPixelated2d((v) => !v)}
                  >
                    锐利像素
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setBg2d((b) => (b === 'checker' ? 'dark' : 'checker'))}
                  >
                    {bg2d === 'checker' ? '切换深底' : '切换透明格'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
