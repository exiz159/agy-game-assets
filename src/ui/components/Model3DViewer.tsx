import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { Grid3x3, Maximize2, Pause, Play, RotateCcw, Sun, Box, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { base64ToArrayBuffer, callAppTool } from '../bridge.js';

interface Props {
  app: App;
  assetId: string;
  relPath: string;
  ext: string;
  fullscreen?: boolean;
  onExpand?: () => void;
}

type LightPreset = 'studio' | 'warm' | 'night';

export const Model3DViewer: React.FC<Props> = ({ app, assetId, relPath, ext, fullscreen = false, onExpand }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [autoRotate, setAutoRotate] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [lightPreset, setLightPreset] = useState<LightPreset>('studio');
  const [animNames, setAnimNames] = useState<string[]>([]);
  const [activeAnim, setActiveAnim] = useState<number>(0);
  const [animPlaying, setAnimPlaying] = useState(true);

  const controlsRef = useRef<OrbitControls | null>(null);
  const rootGroupRef = useRef<THREE.Group | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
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
  const defaultCamRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 }>({
    pos: new THREE.Vector3(2.8, 2.1, 3.2),
    target: new THREE.Vector3(0, 0.4, 0),
  });

  useEffect(() => {
    animPlayingRef.current = animPlaying;
  }, [animPlaying]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let cancelled = false;
    let rafId = 0;

    setLoading(true);
    setError('');
    setAnimNames([]);
    setActiveAnim(0);

    const width = el.clientWidth || 360;
    const height = el.clientHeight || 256;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 500);
    camera.position.set(2.8, 2.1, 3.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 0.35;
    controls.maxDistance = 18;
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
    if (lightPreset === 'warm') {
      hemi.color.setHex(0xfef3c7);
      hemi.intensity = 0.9;
      key.color.setHex(0xffedd5);
      key.intensity = 2.1;
      fill.color.setHex(0xfdba74);
      fill.intensity = 0.7;
      rim.color.setHex(0xfbbf24);
      rim.intensity = 0.8;
    } else if (lightPreset === 'night') {
      hemi.color.setHex(0x3b82f6);
      hemi.intensity = 0.55;
      key.color.setHex(0x93c5fd);
      key.intensity = 1.35;
      fill.color.setHex(0x6366f1);
      fill.intensity = 0.65;
      rim.color.setHex(0x22d3ee);
      rim.intensity = 1.4;
    }

    const grid = new THREE.GridHelper(6, 12, 0x64748b, 0x334155);
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.28;
    grid.visible = showGrid;
    scene.add(grid);
    gridRef.current = grid;

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);
    rootGroupRef.current = rootGroup;

    const fitObject = (obj: THREE.Object3D) => {
      rootGroup.add(obj);
      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const scale = 2.0 / maxDim;
      obj.scale.multiplyScalar(scale);

      const scaledBox = new THREE.Box3().setFromObject(obj);
      const scaledCenter = new THREE.Vector3();
      scaledBox.getCenter(scaledCenter);
      obj.position.x -= scaledCenter.x;
      obj.position.z -= scaledCenter.z;
      obj.position.y -= scaledBox.min.y;

      const finalBox = new THREE.Box3().setFromObject(obj);
      const finalCenter = new THREE.Vector3();
      finalBox.getCenter(finalCenter);

      defaultCamRef.current = {
        pos: new THREE.Vector3(2.3, Math.max(1.2, finalCenter.y + 1.1), 2.8),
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
          fitObject(gltf.scene);
          if (gltf.animations && gltf.animations.length > 0) {
            const mixer = new THREE.AnimationMixer(gltf.scene);
            mixerRef.current = mixer;
            clipsRef.current = gltf.animations;
            const act = mixer.clipAction(gltf.animations[0]);
            act.play();
            actionRef.current = act;
            setAnimNames(gltf.animations.map((c, idx) => c.name || `动画 ${idx + 1}`));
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
          fitObject(obj);
        } else if (ext === '.stl') {
          if (!fileData.base64) throw new Error('STL 数据为空');
          const buffer = base64ToArrayBuffer(fileData.base64);
          const loader = new STLLoader();
          const geo = loader.parse(buffer);
          geo.computeVertexNormals();
          const mat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.25 });
          fitObject(new THREE.Mesh(geo, mat));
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
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const dt = clock.getDelta();
      if (mixerRef.current && animPlayingRef.current) {
        mixerRef.current.update(dt);
      }
      controls.update();
      renderer.render(scene, camera);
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
  }, [app, assetId, relPath, ext]);

  useEffect(() => {
    if (controlsRef.current) controlsRef.current.autoRotate = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    if (gridRef.current) gridRef.current.visible = showGrid;
  }, [showGrid]);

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
    act.reset().play();
    actionRef.current = act;
    setAnimPlaying(true);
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

  const cycleLight = () => {
    setLightPreset((prev) => (prev === 'studio' ? 'warm' : prev === 'warm' ? 'night' : 'studio'));
  };

  return (
    <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
      <div className="preview-stage-surface bg-dark" style={{ cursor: 'grab' }}>
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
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
            color: 'rgba(226,232,240,0.68)',
            pointerEvents: 'none',
          }}
        >
          左键旋转 · 滚轮缩放 · 右键平移
        </div>
      </div>

      <div className="stage-toolbar">
        <div className="stage-group">
          <button
            type="button"
            className={`btn btn-sm ${autoRotate ? 'btn-primary' : ''}`}
            onClick={() => setAutoRotate((v) => !v)}
            title="切换自动旋转"
          >
            <RefreshCw size={12} /> 旋转
          </button>
          <button
            type="button"
            className={`btn btn-sm ${wireframe ? 'btn-primary' : ''}`}
            onClick={() => setWireframe((v) => !v)}
            title="切换线框模式"
          >
            <Box size={12} /> 线框
          </button>
          <button
            type="button"
            className={`btn btn-sm ${showGrid ? 'btn-primary' : ''}`}
            onClick={() => setShowGrid((v) => !v)}
            title="显示/隐藏网格"
          >
            <Grid3x3 size={12} /> 网格
          </button>
          <button type="button" className="btn btn-sm" onClick={cycleLight} title="切换打光">
            <Sun size={12} /> {lightPreset === 'studio' ? '棚拍光' : lightPreset === 'warm' ? '暖光' : '暗夜光'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => dollyCamera(1.25)} title="拉远镜头">
            <ZoomOut size={12} />
          </button>
          <button type="button" className="btn btn-sm" onClick={() => dollyCamera(0.8)} title="拉近镜头">
            <ZoomIn size={12} />
          </button>
          <button type="button" className="btn btn-sm" onClick={resetCamera} title="重置视角">
            <RotateCcw size={12} />
          </button>
        </div>

        {animNames.length > 0 && (
          <div className="stage-group">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAnimPlaying((v) => !v)}
              title={animPlaying ? '暂停动画' : '播放动画'}
            >
              {animPlaying ? <Pause size={12} /> : <Play size={12} />}
            </button>
            <select
              className="glass-select"
              value={activeAnim}
              onChange={(e) => handleSelectAnim(Number(e.target.value))}
            >
              {animNames.map((n, i) => (
                <option key={i} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  );
};
