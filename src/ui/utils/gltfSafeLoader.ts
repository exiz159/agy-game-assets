import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

const WEBGL_FILTERS: Record<number, THREE.TextureFilter> = {
  9728: THREE.NearestFilter,
  9729: THREE.LinearFilter,
  9984: THREE.NearestMipmapNearestFilter,
  9985: THREE.LinearMipmapNearestFilter,
  9986: THREE.NearestMipmapLinearFilter,
  9987: THREE.LinearMipmapLinearFilter,
};

const WEBGL_WRAPPINGS: Record<number, THREE.Wrapping> = {
  33071: THREE.ClampToEdgeWrapping,
  33648: THREE.MirroredRepeatWrapping,
  10497: THREE.RepeatWrapping,
};

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function inferImageMime(uri?: string, fallback = 'image/png'): string {
  if (!uri) return fallback;
  const dataMatch = /^data:([^;,]+)/i.exec(uri);
  if (dataMatch) return dataMatch[1];
  const lower = uri.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return fallback;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode glTF texture via HTMLImageElement'));
    img.src = src;
  });
}

async function decodeBufferViewImage(
  bufferView: ArrayBuffer,
  mimeType: string,
): Promise<ImageBitmap | HTMLImageElement> {
  // Primary fast path: decode directly from in-memory Blob WITHOUT calling fetch("blob:...")!
  // Three.js's built-in ImageBitmapLoader creates a blob: URL and calls fetch(blobUrl),
  // which Antigravity's strict MCP App iframe CSP (connect-src) blocks silently!
  if (typeof createImageBitmap === 'function') {
    try {
      const blob = new Blob([bufferView], { type: mimeType || 'image/png' });
      return await createImageBitmap(blob);
    } catch {
      // Fallback to data: URL HTMLImageElement below
    }
  }
  const dataUrl = `data:${mimeType || 'image/png'};base64,${arrayBufferToBase64(bufferView)}`;
  return loadHtmlImage(dataUrl);
}

/**
 * Creates a GLTFLoader equipped with a CSP-safe embedded texture decoder plugin.
 * Guarantees embedded .glb textures (including NearestFilter 3D pixel-art textures & PBR maps)
 * render cleanly inside sandboxed MCP App iframes without triggering blocked `fetch("blob:...")` calls.
 */
export function createCspSafeGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();

  loader.register((parser) => {
    const decodedSourceCache = new Map<number, Promise<THREE.Texture>>();

    const loadSourceTexture = (sourceIndex: number): Promise<THREE.Texture> => {
      const cached = decodedSourceCache.get(sourceIndex);
      if (cached) return cached;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (parser as any).json as {
        images?: Array<{ bufferView?: number; uri?: string; mimeType?: string; name?: string }>;
        textures?: Array<{ source?: number; sampler?: number; name?: string }>;
        samplers?: Array<{ magFilter?: number; minFilter?: number; wrapS?: number; wrapT?: number }>;
      };
      const sourceDef = json.images?.[sourceIndex];
      if (!sourceDef) {
        return Promise.reject(new Error(`Missing glTF image source ${sourceIndex}`));
      }

      const promise = (async () => {
        if (sourceDef.bufferView !== undefined) {
          const buf = (await parser.getDependency('bufferView', sourceDef.bufferView)) as ArrayBuffer;
          const mime = sourceDef.mimeType || 'image/png';
          const imageData = await decodeBufferViewImage(buf, mime);
          const tex = new THREE.Texture(imageData);
          tex.userData.mimeType = mime;
          tex.needsUpdate = true;
          return tex;
        }
        if (sourceDef.uri) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const basePath = ((parser as any).options?.path as string) || '';
          const resolvedUri =
            /^(data:|https?:|blob:|\/)/i.test(sourceDef.uri) ? sourceDef.uri : `${basePath}${sourceDef.uri}`;
          const img = await loadHtmlImage(resolvedUri);
          const tex = new THREE.Texture(img);
          tex.userData.mimeType = sourceDef.mimeType || inferImageMime(sourceDef.uri);
          tex.needsUpdate = true;
          return tex;
        }
        throw new Error(`glTF image ${sourceIndex} has neither bufferView nor uri`);
      })();

      decodedSourceCache.set(sourceIndex, promise);
      return promise;
    };

    return {
      name: 'VAULT_CSP_SAFE_TEXTURE_LOADER',
      loadTexture(textureIndex: number): Promise<THREE.Texture> | null {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (parser as any).json as {
          images?: Array<{ bufferView?: number; uri?: string; mimeType?: string; name?: string }>;
          textures?: Array<{
            source?: number;
            sampler?: number;
            name?: string;
            extensions?: Record<string, unknown>;
          }>;
          samplers?: Array<{ magFilter?: number; minFilter?: number; wrapS?: number; wrapT?: number }>;
        };
        const textureDef = json.textures?.[textureIndex];
        if (!textureDef || textureDef.source === undefined) return null;

        // Defer specialized compressed textures (KTX2/Basis/WebP ext) to built-in plugins
        if (textureDef.extensions && Object.keys(textureDef.extensions).length > 0) {
          return null;
        }

        const sourceIndex = textureDef.source;
        const sourceDef = json.images?.[sourceIndex];
        if (!sourceDef) return null;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const parserAny = parser as any;
        const cacheKey = `csp:${sourceIndex}:${textureDef.sampler ?? 'default'}`;
        if (parserAny.textureCache?.[cacheKey]) {
          return parserAny.textureCache[cacheKey];
        }

        const texPromise = loadSourceTexture(sourceIndex).then((baseTex) => {
          const texture = baseTex.clone();
          texture.image = baseTex.image;
          texture.flipY = false;
          texture.name = textureDef.name || sourceDef.name || '';
          texture.userData = { ...baseTex.userData };

          const sampler =
            textureDef.sampler !== undefined ? json.samplers?.[textureDef.sampler] || {} : {};
          texture.magFilter =
            (sampler.magFilter !== undefined && (WEBGL_FILTERS[sampler.magFilter] as THREE.MagnificationTextureFilter)) ||
            THREE.LinearFilter;
          texture.minFilter =
            (sampler.minFilter !== undefined && (WEBGL_FILTERS[sampler.minFilter] as THREE.MinificationTextureFilter)) ||
            THREE.LinearMipmapLinearFilter;
          texture.wrapS =
            (sampler.wrapS !== undefined && WEBGL_WRAPPINGS[sampler.wrapS]) || THREE.RepeatWrapping;
          texture.wrapT =
            (sampler.wrapT !== undefined && WEBGL_WRAPPINGS[sampler.wrapT]) || THREE.RepeatWrapping;
          texture.generateMipmaps =
            texture.minFilter !== THREE.NearestFilter && texture.minFilter !== THREE.LinearFilter;
          texture.needsUpdate = true;

          parser.associations.set(texture, { textures: textureIndex });
          return texture;
        });

        if (parserAny.textureCache) {
          parserAny.textureCache[cacheKey] = texPromise;
        }
        return texPromise;
      },
    };
  });

  return loader;
}

export function loadGltfFromBuffer(buffer: ArrayBuffer, resourcePath = ''): Promise<GLTF> {
  const loader = createCspSafeGltfLoader();
  return new Promise<GLTF>((resolve, reject) => {
    loader.parse(buffer, resourcePath, resolve, reject);
  });
}
