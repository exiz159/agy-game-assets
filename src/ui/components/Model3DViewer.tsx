import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import {
  Bone,
  Box,
  Camera,
  Crosshair,
  Eye,
  EyeOff,
  Grid3x3,
  Layers,
  Maximize2,
  Palette,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Sun,
  Video,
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
import { loadGltfFromBuffer } from '../utils/gltfSafeLoader.js';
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
type CameraMode = 'perspective' | 'ortho';

interface PartNodeItem {
  id: string;
  name: string;
  visible: boolean;
  object: THREE.Object3D;
}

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
  const [cameraMode, setCameraMode] = useState<CameraMode>('perspective');
  const [pixelRender, setPixelRender] = useState(false);
  const [capturingCover, setCapturingCover] = useState(false);

  // Sub-mesh visibility toggles (e.g. modular ports, linked/standby states)
  const [partNodes, setPartNodes] = useState<PartNodeItem[]>([]);
  const [showPartsDrawer, setShowPartsDrawer] = useState(false);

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
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null);
  const cameraRef = useRef<THREE.Camera | null>(null);
  const cameraModeRef = useRef<CameraMode>('perspective');
  const pixelRenderRef = useRef<boolean>(false);
  const fullscreenRef = useRef<boolean>(fullscreen);
  const renderFrameRef = useRef<(() => void) | null>(null);
  const orthoBaseHalfHRef = useRef<number>(1.8);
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
    fullscreenRef.current = fullscreen;
  }, [fullscreen]);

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
    setPartNodes([]);
    setShowPartsDrawer(false);
    setCameraMode('perspective');
    cameraModeRef.current = 'perspective';
    setProjectedLabels([]);
    anchorMarkersRef.current = [];
    loadedObjRef.current = null;
    origTransformRef.current = null;

    const width = el.clientWidth || 360;
    const height = el.clientHeight || 256;
    const aspect = width / Math.max(1, height);

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const perspCam = new THREE.PerspectiveCamera(42, aspect, 0.04, 500);
    perspCam.position.set(2.8, 2.1, 3.2);
    perspCamRef.current = perspCam;

    const halfH = 1.8;
    orthoBaseHalfHRef.current = halfH;
    const orthoCam = new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, -50, 500);
    orthoCam.position.set(2.8, 2.1, 3.2);
    orthoCamRef.current = orthoCam;
    cameraRef.current = perspCam;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    const applyRendererResolution = (w: number, h: number) => {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
    };
    applyRendererResolution(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    el.innerHTML = '';
    el.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Zero-MSAA low-res offscreen target + nearest-neighbor blit quad for authentic 3D pixel-art rendering
    const rtType =
      renderer.capabilities.isWebGL2 &&
      (renderer.extensions.has('EXT_color_buffer_float') ||
        renderer.extensions.has('EXT_color_buffer_half_float'))
        ? THREE.HalfFloatType
        : THREE.UnsignedByteType;
    let pixelTarget: THREE.WebGLRenderTarget | null = null;
    const blitScene = new THREE.Scene();
    const blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const blitGeo = new THREE.PlaneGeometry(2, 2);
    const blitMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });
    const blitMesh = new THREE.Mesh(blitGeo, blitMat);
    blitScene.add(blitMesh);

    const makeHelperXRay = (helper: THREE.Object3D, opacity = 0.95) => {
      helper.renderOrder = 999;
      helper.traverse((node) => {
        node.renderOrder = 999;
        const rawMat = (node as THREE.Mesh | THREE.Line).material;
        if (!rawMat) return;
        const mats = Array.isArray(rawMat) ? rawMat : [rawMat];
        for (const mat of mats) {
          mat.depthTest = false;
          mat.depthWrite = false;
          mat.transparent = true;
          mat.opacity = opacity;
          mat.needsUpdate = true;
        }
      });
    };

    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 0.3;
    controls.maxDistance = 20;
    controls.minZoom = 0.25;
    controls.maxZoom = 12;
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

      // Collect meaningful toggleable sub-parts (unwraps single-child non-Mesh wrappers like Arm_* or building roots)
      const collectedParts: PartNodeItem[] = [];
      const seenPartIds = new Set<string>();
      const hasMeshInside = (node: THREE.Object3D): boolean => {
        if ((node as THREE.Mesh).isMesh) return true;
        return node.children.some((c) => hasMeshInside(c));
      };
      const collectParts = (parent: THREE.Object3D, depth: number) => {
        if (depth > 4 || collectedParts.length >= 36) return;
        const candidates = parent.children.filter((ch) => {
          if ((ch as THREE.Bone).isBone) return false;
          const cleanName = ch.name?.trim() || '';
          if (cleanName && ANCHOR_NODE_RE.test(cleanName) && !(ch as THREE.Mesh).isMesh) return false;
          return hasMeshInside(ch);
        });

        // Unwrap single container node regardless of custom root name (e.g. Mechanical_Energy_Tower_3D_Pixel)
        if (candidates.length === 1) {
          const only = candidates[0];
          if (!(only as THREE.Mesh).isMesh && only.children.length > 0) {
            collectParts(only, depth + 1);
            return;
          }
        }

        for (const ch of candidates) {
          if (collectedParts.length >= 36) break;
          const cleanName = ch.name?.trim() || '';
          const isGenericWrapper =
            !cleanName || /^(scene|root|rootnode|armature|group|collection)$/i.test(cleanName);
          if (isGenericWrapper && ch.children.length > 0 && !(ch as THREE.Mesh).isMesh) {
            collectParts(ch, depth + 1);
          } else if (cleanName && !seenPartIds.has(ch.uuid)) {
            seenPartIds.add(ch.uuid);
            collectedParts.push({
              id: ch.uuid,
              name: cleanName,
              visible: ch.visible,
              object: ch,
            });
          }
        }
      };
      collectParts(obj, 0);
      setPartNodes(collectedParts.length >= 2 ? collectedParts : []);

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

      // Build 3D Origin & Anchor Gizmo Group (X-Ray always visible through opaque meshes!)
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
      makeHelperXRay(axes, 0.96);
      makeHelperXRay(forwardArrow, 0.96);
      gizmoGroup.add(axes, forwardArrow);
      gizmoGroup.visible = showAnchorsRef.current;
      scene.add(gizmoGroup);
      originGizmoRef.current = gizmoGroup;

      if (foundBone) {
        const skel = new THREE.SkeletonHelper(obj);
        makeHelperXRay(skel, 0.92);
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
      perspCam.position.copy(defaultCamRef.current.pos);
      orthoCam.position.copy(defaultCamRef.current.pos);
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
          const gltf = await loadGltfFromBuffer(buffer);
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

    const renderCurrentFrame = () => {
      const activeCam = cameraRef.current || perspCam;
      if (pixelRenderRef.current) {
        const w = el.clientWidth || 360;
        const h = el.clientHeight || 256;
        const targetH = Math.max(84, Math.min(180, fullscreenRef.current ? 156 : 112));
        const targetW = Math.max(84, Math.round((targetH * w) / Math.max(1, h)));
        if (!pixelTarget || pixelTarget.width !== targetW || pixelTarget.height !== targetH) {
          pixelTarget?.dispose();
          pixelTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter,
            generateMipmaps: false,
            samples: 0,
            type: rtType,
          });
          blitMat.map = pixelTarget.texture;
          blitMat.needsUpdate = true;
        }
        renderer.setRenderTarget(pixelTarget);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(scene, activeCam);
        renderer.setRenderTarget(null);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(blitScene, blitCam);
      } else {
        renderer.setRenderTarget(null);
        renderer.render(scene, activeCam);
      }
    };
    renderFrameRef.current = renderCurrentFrame;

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

      const activeCam = cameraRef.current || perspCam;
      renderCurrentFrame();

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
            tmpWorldPos.project(activeCam);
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
        const nextAspect = w / h;
        perspCam.aspect = nextAspect;
        perspCam.updateProjectionMatrix();

        const hh = orthoBaseHalfHRef.current;
        orthoCam.left = -hh * nextAspect;
        orthoCam.right = hh * nextAspect;
        orthoCam.top = hh;
        orthoCam.bottom = -hh;
        orthoCam.updateProjectionMatrix();

        applyRendererResolution(w, h);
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
      perspCamRef.current = null;
      orthoCamRef.current = null;
      cameraRef.current = null;
      skeletonHelperRef.current = null;
      originGizmoRef.current = null;
      renderFrameRef.current = null;
      pixelTarget?.dispose();
      blitGeo.dispose();
      blitMat.dispose();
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

  // Switch between Perspective and Orthographic camera seamlessly on OrbitControls
  useEffect(() => {
    cameraModeRef.current = cameraMode;
    const persp = perspCamRef.current;
    const ortho = orthoCamRef.current;
    const ctrl = controlsRef.current;
    const el = containerRef.current;
    if (!persp || !ortho || !ctrl || !el) return;

    const w = el.clientWidth || 360;
    const h = el.clientHeight || 256;
    const aspect = w / Math.max(1, h);

    if (cameraMode === 'ortho') {
      const dist = Math.max(0.5, persp.position.distanceTo(ctrl.target));
      const halfH = Math.max(0.5, dist * Math.tan(THREE.MathUtils.degToRad(persp.fov / 2)));
      orthoBaseHalfHRef.current = halfH;
      ortho.left = -halfH * aspect;
      ortho.right = halfH * aspect;
      ortho.top = halfH;
      ortho.bottom = -halfH;
      ortho.zoom = 1;
      ortho.position.copy(persp.position);
      ortho.lookAt(ctrl.target);
      ortho.updateProjectionMatrix();
      cameraRef.current = ortho;
      ctrl.object = ortho;
      ctrl.update();
    } else {
      const effHalfH = orthoBaseHalfHRef.current / Math.max(0.1, ortho.zoom);
      const nextDist = Math.max(
        0.5,
        Math.min(18, effHalfH / Math.tan(THREE.MathUtils.degToRad(persp.fov / 2))),
      );
      const dir = ortho.position.clone().sub(ctrl.target).normalize();
      if (dir.lengthSq() < 0.0001) dir.set(1, 0.8, 1).normalize();
      persp.position.copy(ctrl.target).addScaledVector(dir, nextDist);
      persp.aspect = aspect;
      persp.updateProjectionMatrix();
      cameraRef.current = persp;
      ctrl.object = persp;
      ctrl.update();
    }
  }, [cameraMode]);

  // Toggle zero-MSAA low-res offscreen pixel-art rendering (simulates Godot 3D SubViewport!)
  useEffect(() => {
    pixelRenderRef.current = pixelRender;
  }, [pixelRender]);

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
    if (renderFrameRef.current) {
      renderFrameRef.current();
    } else {
      renderer.render(scene, camera);
    }
    const dataUrl = renderer.domElement.toDataURL('image/png');
    return dataUrl.split(',')[1] || null;
  };

  const dollyCamera = (factor: number) => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    if (cameraModeRef.current === 'ortho' && orthoCamRef.current) {
      const nextZoom = Math.max(0.25, Math.min(12, orthoCamRef.current.zoom / factor));
      orthoCamRef.current.zoom = nextZoom;
      orthoCamRef.current.updateProjectionMatrix();
      ctrl.update();
      return;
    }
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
    if (orthoCamRef.current) {
      orthoCamRef.current.zoom = 1;
      orthoCamRef.current.updateProjectionMatrix();
    }
    ctrl.update();
  };

  const handleQuickCaptureCover = async () => {
    if (!asset || capturingCover) return;
    const pngBase64 = captureViewportPngBase64();
    if (!pngBase64) {
      onToast?.('3D 画面尚未就绪，请稍后再试');
      return;
    }
    setCapturingCover(true);
    try {
      const coverRel =
        asset.isLooseFile || asset.files.some((f) => f.relPath.startsWith('gallery/') || f.relPath.startsWith('main/'))
          ? 'gallery/cover.png'
          : 'cover.png';
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
        app,
        'app_write_asset_files',
        {
          id: asset.id,
          files: [{ relPath: coverRel, base64: pngBase64 }],
          setPreviewFile: coverRel,
        },
      );
      if (res.bootstrap && onBootstrapUpdated) {
        onBootstrapUpdated(res.bootstrap, res.asset?.id);
      }
      onToast?.('已将当前 3D 视角拍立得设为素材封面（列表缩略图已刷新）');
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : '保存封面失败');
    } finally {
      setCapturingCover(false);
    }
  };

  const togglePartVisibility = (partId: string) => {
    setPartNodes((prev) =>
      prev.map((p) => {
        if (p.id !== partId) return p;
        const nextVis = !p.visible;
        p.object.visible = nextVis;
        return { ...p, visible: nextVis };
      }),
    );
  };

  const showAllParts = () => {
    setPartNodes((prev) =>
      prev.map((p) => {
        p.object.visible = true;
        return { ...p, visible: true };
      }),
    );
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

        <div className="stage-top-actions">
          {asset && !loading && !error && (
            <button
              type="button"
              className="stage-top-btn"
              disabled={capturingCover}
              onClick={() => void handleQuickCaptureCover()}
              title="将当前 3D 旋转角度、打光与渲染模式拍立得保存为素材封面"
            >
              <Camera size={12} /> {capturingCover ? '保存中' : '设封面'}
            </button>
          )}
          {!fullscreen && onExpand && (
            <button type="button" className="stage-top-btn" onClick={onExpand}>
              <Maximize2 size={12} /> 放大
            </button>
          )}
        </div>

        {/* Floating Corner Camera Zoom/Reset Pill (frees up bottom toolbar width in narrow panes!) */}
        <div className="stage-corner-cam">
          <button type="button" className="cam-mini-btn" onClick={() => dollyCamera(1.25)} title="拉远镜头">
            <ZoomOut size={11.5} />
          </button>
          <button type="button" className="cam-mini-btn" onClick={() => dollyCamera(0.8)} title="拉近镜头">
            <ZoomIn size={11.5} />
          </button>
          <button type="button" className="cam-mini-btn" onClick={resetCamera} title="重置视角">
            <RotateCcw size={11.5} />
          </button>
        </div>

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
          {animNames.length > 1 && (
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
          )}

          <div className="timeline-scrubber-row">
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '0 7px' }}
              onClick={() => setAnimPlaying((v) => !v)}
              title={animPlaying ? '暂停动画' : '播放动画'}
            >
              {animPlaying ? <Pause size={11.5} /> : <Play size={11.5} />}
              {animNames.length === 1 && <span>{animNames[0]}</span>}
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

      {/* Zone 4: Single-Row Scrollable Environment, Gizmos & Material Recolor Toolbar (never wraps into messy multi-line blocks!) */}
      <div className="stage-toolbar stage-toolbar-nowrap">
        <div className="stage-scroll-row">
          <button
            type="button"
            className={`btn btn-sm ${autoRotate ? 'btn-primary' : ''}`}
            onClick={() => setAutoRotate((v) => !v)}
            title="切换自动旋转"
          >
            <RefreshCw size={11} /> 旋转
          </button>
          <button
            type="button"
            className={`btn btn-sm ${wireframe ? 'btn-primary' : ''}`}
            onClick={() => setWireframe((v) => !v)}
            title="切换网格线框检视"
          >
            <Box size={11} /> 线框
          </button>
          <button
            type="button"
            className={`btn btn-sm ${gridStep > 0 ? 'btn-primary' : ''}`}
            onClick={cycleGrid}
            title="切换真实米制地面参考格 (1m → 2m → 0.5m → 关)"
          >
            <Grid3x3 size={11} /> {gridStep > 0 ? `${gridStep}m格` : '网格关'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${cameraMode === 'ortho' ? 'btn-primary' : ''}`}
            onClick={() => setCameraMode((m) => (m === 'perspective' ? 'ortho' : 'perspective'))}
            title="切换透视视角 / 正交无畸变视角（检视 3D 像素建筑、塔防等距模型极佳）"
          >
            <Video size={11} /> {cameraMode === 'ortho' ? '正交' : '透视'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${pixelRender ? 'btn-primary' : ''}`}
            onClick={() => setPixelRender((v) => !v)}
            title="开启低清整数像素渲染（在预览台直接模拟 Godot 3D 像素风 SubViewport 效果）"
          >
            <Sparkles size={11} /> 像素化
          </button>
          <button type="button" className="btn btn-sm" onClick={cycleLight} title="切换标准光照环境">
            <Sun size={11} /> {lightPreset === 'studio' ? '棚拍' : lightPreset === 'warm' ? '暖阳' : '暗夜'}
          </button>
          {partNodes.length >= 2 && (
            <button
              type="button"
              className={`btn btn-sm ${showPartsDrawer || partNodes.some((p) => !p.visible) ? 'btn-primary' : ''}`}
              onClick={() => {
                setShowMaterialTuner(false);
                setShowPartsDrawer((v) => !v);
              }}
              title="勾选显隐模型内部命名子部件（如建筑联通/待机接口、武器配件等）"
            >
              <Layers size={11} /> 部件({partNodes.filter((p) => p.visible).length}/{partNodes.length})
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${showAnchors ? 'btn-primary' : ''}`}
            onClick={() => setShowAnchors((v) => !v)}
            title="叠显模型真实 (0,0,0) 枢轴原点、Godot -Z 前向箭头与 Anchor_* 语义挂点"
          >
            <Crosshair size={11} /> 挂点{anchorCount > 0 ? `(${anchorCount})` : ''}
          </button>
          {hasSkeleton && (
            <button
              type="button"
              className={`btn btn-sm ${showSkeleton ? 'btn-primary' : ''}`}
              onClick={() => setShowSkeleton((v) => !v)}
              title="叠显骨骼绑定层级 (SkeletonHelper)"
            >
              <Bone size={11} /> 骨骼
            </button>
          )}
          {morphDefs.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${showMorphBar ? 'btn-primary' : ''}`}
              onClick={() => setShowMorphBar((v) => !v)}
              title="显示/收起形态键变形控制滑条"
            >
              <Sliders size={11} /> 形态({morphDefs.length})
            </button>
          )}
          {asset && (
            <button
              type="button"
              className={`btn btn-sm ${showMaterialTuner ? 'btn-primary' : ''}`}
              onClick={() => {
                setShowPartsDrawer(false);
                setShowMaterialTuner((v) => !v);
              }}
              title="打开 3D 材质槽实时换色、发光微调与新 .glb 变体保存"
            >
              <Palette size={11} /> 材质换色
            </button>
          )}
        </div>
      </div>

      {/* Expandable Named Sub-Mesh Visibility Drawer */}
      {showPartsDrawer && partNodes.length >= 2 && (
        <div className="recolor-drawer" style={{ maxHeight: 175 }}>
          <div className="recolor-drawer-header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
              <Layers size={13} style={{ color: 'var(--accent-text)' }} />
              子部件显隐切换 ({partNodes.filter((p) => p.visible).length}/{partNodes.length})
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              {partNodes.some((p) => !p.visible) && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 22, fontSize: 11 }}
                  onClick={showAllParts}
                >
                  全部显示
                </button>
              )}
              <button
                type="button"
                className="btn btn-icon btn-sm"
                style={{ width: 22, height: 22 }}
                onClick={() => setShowPartsDrawer(false)}
              >
                ×
              </button>
            </div>
          </div>
          <div className="chip-cloud" style={{ padding: 0 }}>
            {partNodes.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`tag-chip ${p.visible ? 'active' : ''}`}
                style={{ opacity: p.visible ? 1 : 0.55 }}
                onClick={() => togglePartVisibility(p.id)}
                title={p.visible ? `点击隐藏部件 ${p.name}` : `点击显示部件 ${p.name}`}
              >
                {p.visible ? <Eye size={10.5} /> : <EyeOff size={10.5} />}
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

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
