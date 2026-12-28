import fs from 'node:fs';
import zlib from 'node:zlib';

export interface PngInspection {
  width: number;
  height: number;
  isComfyUI: boolean;
  comfyPrompt: string;
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function extractComfyPromptSummary(rawPromptJson: string): string {
  try {
    const graph = JSON.parse(rawPromptJson) as Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;
    const positives: string[] = [];
    const models: string[] = [];
    let samplerInfo = '';

    for (const node of Object.values(graph)) {
      if (!node || typeof node !== 'object') continue;
      const cls = String(node.class_type || '');
      const inp = node.inputs || {};

      if (/CLIPTextEncode|TextEncode|Prompt/i.test(cls)) {
        const text =
          (typeof inp.text === 'string' && inp.text) ||
          (typeof inp.prompt === 'string' && inp.prompt) ||
          (typeof inp.positive === 'string' && inp.positive) ||
          '';
        const trimmed = text.trim();
        if (trimmed && trimmed.length > 2 && !/^(worst quality|lowres|bad anatomy|nsfw|watermark)/i.test(trimmed)) {
          if (!positives.includes(trimmed)) positives.push(trimmed);
        }
      }

      if (/CheckpointLoader|UNETLoader|DiffusionModelLoader/i.test(cls)) {
        const name = String(inp.ckpt_name || inp.unet_name || inp.model_name || '').trim();
        if (name && !models.includes(name)) models.push(name);
      }

      if (/KSampler/i.test(cls) && !samplerInfo) {
        const parts: string[] = [];
        if (inp.steps) parts.push(`steps=${inp.steps}`);
        if (inp.cfg) parts.push(`cfg=${inp.cfg}`);
        if (inp.sampler_name) parts.push(`sampler=${inp.sampler_name}`);
        if (inp.seed !== undefined) parts.push(`seed=${inp.seed}`);
        if (parts.length > 0) samplerInfo = parts.join(', ');
      }
    }

    const lines: string[] = [];
    if (positives.length > 0) {
      lines.push(`提示词: ${positives.slice(0, 2).join(' | ').slice(0, 600)}`);
    }
    if (models.length > 0) {
      lines.push(`模型: ${models.slice(0, 2).join(', ')}`);
    }
    if (samplerInfo) {
      lines.push(`参数: ${samplerInfo}`);
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

export function inspectPngFile(filePath: string): PngInspection | null {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size < 24) return null;
    // Read up to 2MB for header + text chunks (ComfyUI chunks sit before or after IDAT)
    const maxRead = Math.min(stat.size, 4 * 1024 * 1024);
    const buf = Buffer.allocUnsafe(maxRead);
    fd = fs.openSync(filePath, 'r');
    const bytesRead = fs.readSync(fd, buf, 0, maxRead, 0);
    fs.closeSync(fd);
    fd = null;

    if (bytesRead < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;

    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);

    let isComfyUI = false;
    let promptRaw = '';
    let genericParams = '';

    let offset = 8;
    while (offset + 12 <= bytesRead) {
      const length = buf.readUInt32BE(offset);
      const type = buf.toString('ascii', offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bytesRead) break;

      if (type === 'tEXt') {
        const sep = buf.indexOf(0, dataStart);
        if (sep > dataStart && sep < dataEnd) {
          const key = buf.toString('latin1', dataStart, sep);
          const val = buf.toString('utf8', sep + 1, dataEnd);
          if (key === 'prompt') {
            isComfyUI = true;
            promptRaw = val;
          } else if (key === 'workflow') {
            isComfyUI = true;
          } else if (key === 'parameters' && !genericParams) {
            genericParams = val.slice(0, 800);
          }
        }
      } else if (type === 'iTXt') {
        const sep = buf.indexOf(0, dataStart);
        if (sep > dataStart && sep < dataEnd) {
          const key = buf.toString('latin1', dataStart, sep);
          const compressionFlag = buf[sep + 1];
          const langEnd = buf.indexOf(0, sep + 3);
          const transEnd = langEnd >= 0 ? buf.indexOf(0, langEnd + 1) : -1;
          if (transEnd >= 0 && transEnd + 1 < dataEnd) {
            let val = '';
            try {
              const rawSlice = buf.subarray(transEnd + 1, dataEnd);
              val = compressionFlag === 1 ? zlib.inflateSync(rawSlice).toString('utf8') : rawSlice.toString('utf8');
            } catch {
              val = '';
            }
            if (key === 'prompt') {
              isComfyUI = true;
              promptRaw = val;
            } else if (key === 'workflow') {
              isComfyUI = true;
            }
          }
        }
      } else if (type === 'IEND') {
        break;
      }

      offset = dataEnd + 4;
    }

    const comfyPrompt = promptRaw ? extractComfyPromptSummary(promptRaw) : genericParams;
    return { width, height, isComfyUI, comfyPrompt };
  } catch {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    return null;
  }
}
