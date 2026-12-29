import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import {
  Bone,
  Box,
  Crosshair,
  Grid3x3,
  Layers,
  Maximize2,
  Palette,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sun,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import {
  getSemanticFileLabel,
  translateAnchorNodeName,
  translateClipName,
  translateMorphName,
} from '../../shared/semanticLabels.js';
import type { AssetFileInfo, AssetItem, VaultBootstrap } from '../../shared/types.js';
import { base64ToArrayBuffer, callAppTool } from '../bridge.js';
import {
  collectMaterialSlots,
  Material3DTuner,
  type MaterialSlotRecord,
} from './Material3DTuner.js';

interface Props {
  app: App;
  asset?: AssetItem;
  assetId: string;
  relPath: string;
  ext: string;
  siblingModels?: AssetFileInfo[];
  onSelectModel?: (relPath: string) => void;
  fullscreen?: boolean;
  onExpand?: () => void;
  onBootstrapUpdated?: (bootstrap: VaultBootstrap, selectAssetId?: string) => void;
  onToast?: (msg: string) => void;
}

type LightPreset = 'studio' | 'warm' | 'night';
type GridStepMode = 0 | 0.5 | 1 | 2;

interface MorphSliderDef {
  key: string;
  label: string;
  value: number;
  bindings: Array<{ mesh: THREE.Mesh; index: number }>;
}

interface AnchorMarker3D {
  id: string;
  label: string;
  isOrigin?: boolean;
  node: THREE.Object3D;
}

interface ProjectedLabel {
  id: string;
  label: string;
  isOrigin?: boolean;
  x: number;
  y: number;
  visible: boolean;
}

const ANCHOR_NODE_RE =
  /^(anchor|socket|point|marker|mount|locator|attach)[_.-]|(_anchor|_socket|_muzzle|_grip)$/i;

export const Model3DViewer: React.FC<Props> = ({
  app,
  asset,
  assetId,
  relPath,
  ext,
  siblingModels = [],
  onSelectModel,
  fullscreen = false,
  onExpand,
  onBootstrapUpdated,
  onToast,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [autoRotate, setAutoRotate] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [gridStep, setGridStep] = useState<GridStepMode>(1);
  const [lightPreset, setLightPreset] = useState<LightPreset>('studio');

  // Engineering overlays & metadata
  const [metricInfo, setMetricInfo] = useState<string>('');
  const [showAnchors, setShowAnchors] = useState(false);
  const [anchorCount, setAnchorCount] = useState(0);
  const [projectedLabels, setProjectedLabels] = useState<ProjectedLabel[]>([]);
  const [hasSkeleton, setHasSkeleton] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);

  // Zone 2: Morph targets (Shape Keys)
  const [morphDefs, setMorphDefs] = useState<MorphSliderDef[]>([]);
  const [showMorphBar, setShowMorphBar] = useState(true);

  // Zone 3: Animations & frame timeline
  const [animNames, setAnimNames] = useState<string[]>([]);
  const [activeAnim, setActiveAnim] = useState<number>(0);
  const [animPlaying, setAnimPlaying] = useState(true);
  const [animSpeed, setAnimSpeed] = useState<number>(1);
  const [animTime, setAnimTime] = useState<number>(0);
  const [animDuration, setAnimDuration] = useState<number>(0);

  // Material Recolor & Cover Snapshot Drawer
  const [showMaterialTuner, setShowMaterialTuner] = useState(false);
  const [materialSlots, setMaterialSlots] = useState<MaterialSlotRecord[]>([]);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rootGroupRef = useRef<THREE.Group | null>(null);
  const loadedObjRef = useRef<THREE.Object3D | null>(null);
  const origTransformRef = useRef<{ pos: THREE.Vector3; scale: THREE.Vector3 } | null>(null);
  const fitScaleRef = useRef<number>(1);
  const gridGroupRef = useRef<THREE.Group | null>(null);
  const originGizmoRef = useRef<THREE.Group | null>(null);
  const skeletonHelperRef = useRef<THREE.SkeletonHelper | null>(null);
  const anchorMarkersRef = useRef<AnchorMarker3D[]>([]);
  const showAnchorsRef = useRef(false);

  const lightsRef = useRef<{
    hemi: THREE.HemisphereLight;
    key: THREE.DirectionalLight;
    fill: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
  } | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const clipsRef = useRef<THREE.AnimationClip[]>([]);
  const actionRef = useRef<THREE.AnimationAction | null>(null);
  const animPlayingRef = useRef(true);
  const animSpeedRef = useRef(1);
  const defaultCamRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 }>({
    pos: new THREE.Vector3(2.8, 2.1, 3.2),
    target: new THREE.Vector3(0, 0.4, 0),
  });

  useEffect(() => {
    animPlayingRef.current = animPlaying;
  }, [animPlaying]);

  useEffect(() => {
    animSpeedRef.current = animSpeed;
    if (actionRef.current) {
      actionRef.current.setEffectiveTimeScale(animSpeed);
    }
  }, [animSpeed]);

  useEffect(() => {
    showAnchorsRef.current = showAnchors;
    if (originGizmoRef.current) {
      originGizmoRef.current.visible = showAnchors;
    }
    if (!showAnchors) {
      setProjectedLabels([]);
    }
  }, [showAnchors]);

  const rebuildCalibratedGrid = useCallback((stepMeters: GridStepMode) => {
    const grp = gridGroupRef.current;
    if (!grp) return;
    while (grp.children.length > 0) {
      const ch = grp.children[0];
      grp.remove(ch);
      if ((ch as THREE.GridHelper).geometry) (ch as THREE.GridHelper).geometry.dispose();
    }
    if (stepMeters === 0) return;

    const fitScale = fitScaleRef.current || 1;
    const cellVisual = Math.max(0.15, Math.min(2.5, stepMeters * fitScale));
    const divisions = Math.max(6, Math.min(24, Math.round(6 / cellVisual) * 2));
    const gridSize = divisions * cellVisual;
    const grid = new THREE.GridHelper(gridSize, divisions, 0x64748b, 0x334155);
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.28;
    grp.add(grid);
  }, []);

  useEffect(() => {
    rebuildCalibratedGrid(gridStep);
  }, [gridStep, rebuildCalibratedGrid]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let cancelled = false;
    let rafId = 0;

    setLoading(true);
    setError('');
    setMetricInfo('');
    setAnimNames([]);
    setActiveAnim(0);
    setAnimTime(0);
    setAnimDuration(0);
    setMorphDefs([]);
    setMaterialSlots([]);
    setAnchorCount(0);
    setHasSkeleton(false);
    setShowSkeleton(false);
    setProjectedLabels([]);
    anchorMarkersRef.current = [];
    loadedObjRef.current = null;
    origTransformRef.current = null;

    const width = el.clientWidth || 360;
    const height = el.clientHeight || 256;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.04, 500);
    camera.position.set(2.8, 2.1, 3.2);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    el.innerHTML = '';
    el.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 0.3;
    controls.maxDistance = 20;
    controls.zoomSpeed = 1.15;
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 1.6;
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95);
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    key.position.set(4, 6, 5);
    const fill = new THREE.DirectionalLight(0x93c5fd, 0.75);
    fill.position.set(-4, 3, -2);
    const rim = new THREE.DirectionalLight(0xa78bfa, 0.65);
    rim.position.set(0, 4, -5);
    scene.add(hemi, key, fill, rim);
    lightsRef.current = { hemi, key, fill, rim };

    const gridGroup = new THREE.Group();
    scene.add(gridGroup);
    gridGroupRef.current = gridGroup;

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);
    rootGroupRef.current = rootGroup;

    const inspectAndFitObject = (obj: THREE.Object3D) => {
      origTransformRef.current = {
        pos: obj.position.clone(),
        scale: obj.scale.clone(),
      };

      // Measure TRUE original metric dimensions & triangle count before viewer fit scaling
      obj.updateMatrixWorld(true);
      const rawBox = new THREE.Box3().setFromObject(obj);
      const rawSize = new THREE.Vector3();
      rawBox.getSize(rawSize);

      let tris = 0;
      let foundBone = false;
      const morphMap = new Map<string, MorphSliderDef>();
      const anchors: AnchorMarker3D[] = [
        { id: '__origin__', label: '原点 (0,0,0)', isOrigin: true, node: obj },
      ];

      obj.traverse((child) => {
        if ((child as THREE.Bone).isBone || (child as THREE.SkinnedMesh).isSkinnedMesh) {
          foundBone = true;
        }
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          const geo = m.geometry;
          if (geo) {
            tris += geo.index ? Math.round(geo.index.count / 3) : Math.round((geo.attributes.position?.count || 0) / 3);
          }
          if (m.morphTargetDictionary && m.morphTargetInfluences) {
            for (const [mName, mIdx] of Object.entries(m.morphTargetDictionary)) {
              const existing = morphMap.get(mName);
              if (existing) {
                existing.bindings.push({ mesh: m, index: mIdx });
              } else {
                morphMap.set(mName, {
                  key: mName,
                  label: translateMorphName(mName),
                  value: m.morphTargetInfluences[mIdx] || 0,
                  bindings: [{ mesh: m, index: mIdx }],
                });
              }
            }
          }
        }
        if (child !== obj && child.name && ANCHOR_NODE_RE.test(child.name)) {
          anchors.push({
            id: child.uuid,
            label: translateAnchorNodeName(child.name),
            node: child,
          });
        }
      });

      const fmtDim = (v: number) => (v >= 10 ? v.toFixed(1) : v.toFixed(2));
      const trisStr = tris >= 1000 ? `${(tris / 1000).toFixed(1)}K 面` : `${tris} 面`;
      setMetricInfo(`${fmtDim(rawSize.x)}×${fmtDim(rawSize.z)}×${fmtDim(rawSize.y)}m · ${trisStr}`);
      setHasSkeleton(foundBone);
      setMorphDefs(Array.from(morphMap.values()));
      setMaterialSlots(collectMaterialSlots(obj));
      anchorMarkersRef.current = anchors;
      setAnchorCount(Math.max(0, anchors.length - 1));

      // Fit object cleanly into stage while preserving exact localToWorld mapping on `obj`
      rootGroup.add(obj);
      const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.001);
      const scale = 2.0 / maxDim;
      fitScaleRef.current = scale;
      obj.scale.multiplyScalar(scale);

      const scaledBox = new THREE.Box3().setFromObject(obj);
      const scaledCenter = new THREE.Vector3();
      scaledBox.getCenter(scaledCenter);
      obj.position.x -= scaledCenter.x;
      obj.position.z -= scaledCenter.z;
      obj.position.y -= scaledBox.min.y;
      obj.updateMatrixWorld(true);

      // Build 3D Origin & Anchor Gizmo Group (tracks true local (0,0,0) + Godot -Z forward + anchor spheres)
      const gizmoGroup = new THREE.Group();
      const axes = new THREE.AxesHelper(0.38);
      const forwardArrow = new THREE.ArrowHelper(
        new THREE.Vector3(0, 0, -1),
        new THREE.Vector3(0, 0, 0),
        0.52,
        0x38bdf8,
        0.11,
        0.06,
      );
      gizmoGroup.add(axes, forwardArrow);
      gizmoGroup.visible = showAnchorsRef.current;
      scene.add(gizmoGroup);
      originGizmoRef.current = gizmoGroup;

      if (foundBone) {
        const skel = new THREE.SkeletonHelper(obj);
        skel.visible = false;
        scene.add(skel);
        skeletonHelperRef.current = skel;
      }

      rebuildCalibratedGrid(gridStep);
      loadedObjRef.current = obj;

      const finalBox = new THREE.Box3().setFromObject(obj);
      const finalCenter = new THREE.Vector3();
      finalBox.getCenter(finalCenter);

      defaultCamRef.current = {
        pos: new THREE.Vector3(2.3, Math.max(1.2, finalCenter.y + 1.08), 2.8),
        target: finalCenter.clone(),
      };
      camera.position.copy(defaultCamRef.current.pos);
      controls.target.copy(defaultCamRef.current.target);
      controls.update();
    };

    const loadModel = async () => {
      try {
        const fileData = await callAppTool<{ base64?: string; text?: string }>(app, 'app_read_file_data', {
          assetId,
          relPath,
          asText: ext === '.obj',
        });
        if (cancelled) return;

        if (ext === '.glb' || ext === '.gltf') {
          if (!fileData.base64) throw new Error('模型数据为空');
          const buffer = base64ToArrayBuffer(fileData.base64);
          const loader = new GLTFLoader();
          const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>((res, rej) => {
            loader.parse(buffer, '', res, rej);
          });
          if (cancelled) return;
          inspectAndFitObject(gltf.scene);
          if (gltf.animations && gltf.animations.length > 0) {
            const mixer = new THREE.AnimationMixer(gltf.scene);
            mixerRef.current = mixer;
            clipsRef.current = gltf.animations;
            const firstClip = gltf.animations[0];
            const act = mixer.clipAction(firstClip);
            act.setEffectiveTimeScale(animSpeedRef.current);
            act.play();
            actionRef.current = act;
            setAnimNames(gltf.animations.map((c, idx) => translateClipName(c.name || `动画 ${idx + 1}`)));
            setAnimDuration(firstClip.duration || 0);
          }
        } else if (ext === '.obj') {
          const loader = new OBJLoader();
          const obj = loader.parse(fileData.text || '');
          obj.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
              const mesh = child as THREE.Mesh;
              if (!mesh.material) {
                mesh.material = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.55, metalness: 0.15 });
              }
            }
          });
          inspectAndFitObject(obj);
        } else if (ext === '.stl') {
          if (!fileData.base64) throw new Error('STL 数据为空');
          const buffer = base64ToArrayBuffer(fileData.base64);
          const loader = new STLLoader();
          const geo = loader.parse(buffer);
          geo.computeVertexNormals();
          const mat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.25 });
          inspectAndFitObject(new THREE.Mesh(geo, mat));
        } else {
          throw new Error(`暂不支持直接 3D 渲染该后缀 (${ext})`);
        }
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    };

    void loadModel();

    const clock = new THREE.Clock();
    const tmpWorldPos = new THREE.Vector3();
    let uiSyncFrame = 0;

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const dt = clock.getDelta();
      if (mixerRef.current && animPlayingRef.current) {
        mixerRef.current.update(dt);
      }
      controls.update();

      // Sync origin gizmo position with true local (0,0,0) of loaded object
      if (loadedObjRef.current && originGizmoRef.current && showAnchorsRef.current) {
        tmpWorldPos.set(0, 0, 0);
        loadedObjRef.current.localToWorld(tmpWorldPos);
        originGizmoRef.current.position.copy(tmpWorldPos);
      }

      renderer.render(scene, camera);

      uiSyncFrame += 1;
      if (uiSyncFrame % 3 === 0) {
        if (actionRef.current && animPlayingRef.current) {
          setAnimTime(actionRef.current.time);
        }
        if (showAnchorsRef.current && anchorMarkersRef.current.length > 0) {
          const w = el.clientWidth || 1;
          const h = el.clientHeight || 1;
          const labels: ProjectedLabel[] = anchorMarkersRef.current.map((mk) => {
            tmpWorldPos.set(0, 0, 0);
            mk.node.localToWorld(tmpWorldPos);
            tmpWorldPos.project(camera);
            const visible = tmpWorldPos.z >= -1 && tmpWorldPos.z <= 1;
            return {
              id: mk.id,
              label: mk.label,
              isOrigin: mk.isOrigin,
              x: Math.round((tmpWorldPos.x * 0.5 + 0.5) * w),
              y: Math.round((-tmpWorldPos.y * 0.5 + 0.5) * h),
              visible,
            };
          });
          setProjectedLabels(labels);
        }
      }
    };
    tick();

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 10 && h > 10) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(el);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      mixerRef.current = null;
      actionRef.current = null;
      clipsRef.current = [];
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      skeletonHelperRef.current = null;
      originGizmoRef.current = null;
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mat) => mat?.dispose?.());
        }
      });
      renderer.dispose();
    };
  }, [app, assetId, relPath, ext, rebuildCalibratedGrid]);

  useEffect(() => {
    if (controlsRef.current) controlsRef.current.autoRotate = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    if (skeletonHelperRef.current) skeletonHelperRef.current.visible = showSkeleton;
  }, [showSkeleton]);

  useEffect(() => {
    const grp = rootGroupRef.current;
    if (!grp) return;
    grp.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat && 'wireframe' in mat) {
            (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
          }
        }
      }
    });
  }, [wireframe]);

  useEffect(() => {
    const L = lightsRef.current;
    if (!L) return;
    if (lightPreset === 'studio') {
      L.hemi.color.setHex(0xdbeafe);
      L.hemi.intensity = 0.95;
      L.key.color.setHex(0xffffff);
      L.key.intensity = 1.8;
      L.fill.color.setHex(0x93c5fd);
      L.fill.intensity = 0.75;
      L.rim.color.setHex(0xa78bfa);
      L.rim.intensity = 0.65;
    } else if (lightPreset === 'warm') {
      L.hemi.color.setHex(0xfef3c7);
      L.hemi.intensity = 0.9;
      L.key.color.setHex(0xffedd5);
      L.key.intensity = 2.1;
      L.fill.color.setHex(0xfdba74);
      L.fill.intensity = 0.7;
      L.rim.color.setHex(0xfbbf24);
      L.rim.intensity = 0.8;
    } else {
      L.hemi.color.setHex(0x3b82f6);
      L.hemi.intensity = 0.55;
      L.key.color.setHex(0x93c5fd);
      L.key.intensity = 1.35;
      L.fill.color.setHex(0x6366f1);
      L.fill.intensity = 0.65;
      L.rim.color.setHex(0x22d3ee);
      L.rim.intensity = 1.4;
    }
  }, [lightPreset]);

  const handleSelectAnim = (idx: number) => {
    setActiveAnim(idx);
    const mixer = mixerRef.current;
    const clip = clipsRef.current[idx];
    if (!mixer || !clip) return;
    actionRef.current?.stop();
    const act = mixer.clipAction(clip);
    act.reset();
    act.setEffectiveTimeScale(animSpeed);
    act.play();
    actionRef.current = act;
    setAnimDuration(clip.duration || 0);
    setAnimTime(0);
    setAnimPlaying(true);
  };

  const handleScrubTimeline = (nextSec: number) => {
    const mixer = mixerRef.current;
    const act = actionRef.current;
    if (!mixer || !act) return;
    setAnimPlaying(false);
    animPlayingRef.current = false;
    act.paused = false;
    act.time = nextSec;
    mixer.update(0);
    setAnimTime(nextSec);
  };

  const handleMorphChange = (morphKey: string, val: number) => {
    setMorphDefs((prev) =>
      prev.map((m) => {
        if (m.key !== morphKey) return m;
        for (const b of m.bindings) {
          if (b.mesh.morphTargetInfluences) {
            b.mesh.morphTargetInfluences[b.index] = val;
          }
        }
        return { ...m, value: val };
      }),
    );
  };

  const captureViewportPngBase64 = (): string | null => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!renderer || !scene || !camera) return null;
    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');
    return dataUrl.split(',')[1] || null;
  };

  const dollyCamera = (factor: number) => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const offset = ctrl.object.position.clone().sub(ctrl.target);
    const nextLen = Math.max(ctrl.minDistance, Math.min(ctrl.maxDistance, offset.length() * factor));
    offset.setLength(nextLen);
    ctrl.object.position.copy(ctrl.target).add(offset);
    ctrl.update();
  };

  const resetCamera = () => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    ctrl.object.position.copy(defaultCamRef.current.pos);
    ctrl.target.copy(defaultCamRef.current.target);
    ctrl.update();
  };

  const cycleGrid = () => {
    setGridStep((prev) => (prev === 1 ? 2 : prev === 2 ? 0.5 : prev === 0.5 ? 0 : 1));
  };

  const cycleLight = () => {
    setLightPreset((prev) => (prev === 'studio' ? 'warm' : prev === 'warm' ? 'night' : 'studio'));
  };

  const cycleSpeed = () => {
    setAnimSpeed((prev) => (prev === 1 ? 0.5 : prev === 0.5 ? 1.5 : 1));
  };

  const totalFrames24 = Math.max(1, Math.round(animDuration * 24));
  const curFrame24 = Math.min(totalFrames24, Math.max(1, Math.round(animTime * 24) + 1));

  return (
    <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
      {/* Zone 1: 3D Interactive Stage */}
      <div className="preview-stage-surface bg-dark" style={{ cursor: 'grab' }}>
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

        {/* Projected 3D Origin & Anchor Floating Chinese Badges */}
        {showAnchors &&
          projectedLabels.map((pl) =>
            pl.visible ? (
              <div
                key={pl.id}
                className={`anchor-3d-tag ${pl.isOrigin ? 'is-origin' : ''}`}
                style={{ left: `${pl.x}px`, top: `${pl.y}px` }}
              >
                <span className="anchor-3d-dot" />
                <span>{pl.label}</span>
              </div>
            ) : null,
          )}

        {!fullscreen && onExpand && (
          <button type="button" className="stage-expand-btn" onClick={onExpand}>
            <Maximize2 size={12} /> 放大预览
          </button>
        )}

        {loading && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              fontSize: 12,
              color: 'rgba(255,255,255,0.75)',
              pointerEvents: 'none',
            }}
          >
            <RefreshCw size={15} style={{ animation: 'spin 1s linear infinite' }} />
            正在载入 3D 模型...
          </div>
        )}

        {error && (
          <div
            style={{
              position: 'absolute',
              inset: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              fontSize: 12,
              color: '#fda4af',
            }}
          >
            3D 预览加载失败：{error}
          </div>
        )}

        <div
          style={{
            position: 'absolute',
            top: 8,
            left: 10,
            fontSize: 10.5,
            color: 'rgba(226,232,240,0.72)',
            pointerEvents: 'none',
          }}
        >
          左键旋转 · 滚轮缩放 · 右键平移
        </div>

        {metricInfo && <div className="stage-info-pill">{metricInfo}</div>}
      </div>

      {/* Zone 2: Adaptive Sub-Model & ShapeKey / Morph Switcher (hidden automatically on single static mesh) */}
      {(siblingModels.length > 1 || (morphDefs.length > 0 && showMorphBar)) && (
        <div className="stage-adaptive-bar">
          {siblingModels.length > 1 && onSelectModel && (
            <div className="pill-scroll" style={{ width: '100%' }}>
              <span className="zone-label">
                <Layers size={11} /> 子模型
              </span>
              {siblingModels.map((m) => {
                const label = getSemanticFileLabel(m, asset?.slug, asset?.fileLabels);
                return (
                  <button
                    key={m.relPath}
                    type="button"
                    className={`tag-chip ${m.relPath === relPath ? 'active' : ''}`}
                    onClick={() => onSelectModel(m.relPath)}
                    title={m.relPath}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {morphDefs.length > 0 && showMorphBar && (
            <div className="morph-sliders-row">
              <span className="zone-label">
                <Sliders size={11} /> 变形/形态
              </span>
              {morphDefs.map((m) => (
                <label key={m.key} className="morph-slider-pill">
                  <span>
                    {m.label} {Math.round(m.value * 100)}%
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={m.value}
                    onChange={(e) => handleMorphChange(m.key, Number(e.target.value))}
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Zone 3: Unified Action Capsules & Frame Timeline Scrubber (hidden automatically on static 3D models) */}
      {animNames.length > 0 && (
        <div className="stage-timeline-bar">
          <div className="pill-scroll">
            {animNames.map((n, idx) => (
              <button
                key={idx}
                type="button"
                className={`tag-chip ${activeAnim === idx ? 'active' : ''}`}
                onClick={() => handleSelectAnim(idx)}
              >
                {n}
              </button>
            ))}
          </div>

          <div className="timeline-scrubber-row">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAnimPlaying((v) => !v)}
              title={animPlaying ? '暂停动画' : '播放动画'}
            >
              {animPlaying ? <Pause size={11.5} /> : <Play size={11.5} />}
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0.01, animDuration)}
              step={0.01}
              value={Math.min(animTime, animDuration || 0.01)}
              onChange={(e) => handleScrubTimeline(Number(e.target.value))}
              style={{ flex: 1, accentColor: '#6384ff', height: 4 }}
              title="拖拽逐帧检视动作细节"
            />
            <span className="timeline-readout">
              帧 {curFrame24}/{totalFrames24}
            </span>
            <button type="button" className="btn btn-sm" onClick={cycleSpeed} title="切换播放倍速">
              {animSpeed}×
            </button>
          </div>
        </div>
      )}

      {/* Zone 4: Unified Environment, Engineering Gizmos & Material Recolor Toolbar */}
      <div className="stage-toolbar">
        <div className="stage-group">
          <button
            type="button"
            className={`btn btn-sm ${autoRotate ? 'btn-primary' : ''}`}
            onClick={() => setAutoRotate((v) => !v)}
            title="切换自动旋转"
          >
            <RefreshCw size={11.5} /> 旋转
          </button>
          <button
            type="button"
            className={`btn btn-sm ${wireframe ? 'btn-primary' : ''}`}
            onClick={() => setWireframe((v) => !v)}
            title="切换网格线框检视"
          >
            <Box size={11.5} /> 线框
          </button>
          <button
            type="button"
            className={`btn btn-sm ${gridStep > 0 ? 'btn-primary' : ''}`}
            onClick={cycleGrid}
            title="切换真实米制地面参考格 (1m → 2m → 0.5m → 关)"
          >
            <Grid3x3 size={11.5} /> {gridStep > 0 ? `${gridStep}m格` : '网格关'}
          </button>
          <button type="button" className="btn btn-sm" onClick={cycleLight} title="切换标准光照环境">
            <Sun size={11.5} /> {lightPreset === 'studio' ? '棚拍' : lightPreset === 'warm' ? '暖阳' : '暗夜'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${showAnchors ? 'btn-primary' : ''}`}
            onClick={() => setShowAnchors((v) => !v)}
            title="叠显模型真实 (0,0,0) 枢轴原点、Godot -Z 前向箭头与 Anchor_* 语义挂点"
          >
            <Crosshair size={11.5} /> 挂点{anchorCount > 0 ? `(${anchorCount})` : ''}
          </button>
          {hasSkeleton && (
            <button
              type="button"
              className={`btn btn-sm ${showSkeleton ? 'btn-primary' : ''}`}
              onClick={() => setShowSkeleton((v) => !v)}
              title="叠显骨骼绑定层级 (SkeletonHelper)"
            >
              <Bone size={11.5} /> 骨骼
            </button>
          )}
          {morphDefs.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${showMorphBar ? 'btn-primary' : ''}`}
              onClick={() => setShowMorphBar((v) => !v)}
              title="显示/收起形态键变形控制滑条"
            >
              <Sliders size={11.5} /> 形态({morphDefs.length})
            </button>
          )}
        </div>

        <div className="stage-group">
          <button type="button" className="btn btn-sm" onClick={() => dollyCamera(1.25)} title="拉远镜头">
            <ZoomOut size={11.5} />
          </button>
          <button type="button" className="btn btn-sm" onClick={() => dollyCamera(0.8)} title="拉近镜头">
            <ZoomIn size={11.5} />
          </button>
          <button type="button" className="btn btn-sm" onClick={resetCamera} title="重置视角">
            <RotateCcw size={11.5} />
          </button>
          {asset && (
            <button
              type="button"
              className={`btn btn-sm ${showMaterialTuner ? 'btn-primary' : ''}`}
              onClick={() => setShowMaterialTuner((v) => !v)}
              title="打开 3D 材质槽实时换色、发光微调、拍立得封面与新 .glb 变体保存"
            >
              <Palette size={11.5} /> 换色/封面
            </button>
          )}
        </div>
      </div>

      {/* Expandable 3D Material Recolor & Polaroid Cover Drawer */}
      {showMaterialTuner && asset && (
        <Material3DTuner
          app={app}
          asset={asset}
          activeRelPath={relPath}
          slots={materialSlots}
          exportTargetObj={loadedObjRef.current}
          origTransform={origTransformRef.current}
          animations={clipsRef.current}
          captureViewportPngBase64={captureViewportPngBase64}
          onClose={() => setShowMaterialTuner(false)}
          onBootstrapUpdated={onBootstrapUpdated}
          onToast={onToast}
        />
      )}
    </div>
  );
};
