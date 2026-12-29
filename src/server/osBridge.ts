import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AssetItem, VaultSettings } from '../shared/types.js';

export async function runHeadlessBlenderGlbExport(params: {
  blenderExe: string;
  fullBlend: string;
  outGlbFull: string;
}): Promise<string> {
  if (!fs.existsSync(params.blenderExe)) {
    throw new Error(`未找到 Blender 可执行文件 (${params.blenderExe})，请先在右上角设置中配置 Blender 路径`);
  }

  const pyExpr = [
    'import bpy',
    `out_path = r"""${params.outGlbFull}"""`,
    'bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_apply=True)',
    'print("EXPORT_GLB_OK:", out_path)',
  ].join('; ');

  return await new Promise<string>((resolve, reject) => {
    const child = spawn(params.blenderExe, ['--background', params.fullBlend, '--python-expr', pyExpr], {
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += String(d);
    });
    child.stderr.on('data', (d) => {
      stderr += String(d);
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(params.outGlbFull)) {
        resolve((stdout + '\n' + stderr).slice(-1500));
      } else {
        reject(new Error(`Blender 导出失败 (code=${code}): ${(stderr || stdout).slice(-600)}`));
      }
    });
  });
}

export function launchLocalTarget(params: {
  mode: 'folder' | 'default' | 'blender' | 'godot' | 'vault' | 'source_project';
  vaultDir: string;
  settings: VaultSettings;
  item?: AssetItem;
  resolvedFilePath?: string;
}): { ok: boolean; targetPath: string } {
  let targetPath = params.vaultDir;

  if (params.mode === 'source_project') {
    if (!params.item || !params.item.sourceProjectPath) {
      throw new Error('该素材未设置关联源工程路径');
    }
    if (!fs.existsSync(params.item.sourceProjectPath)) {
      throw new Error(`源工程目录不存在: ${params.item.sourceProjectPath}`);
    }
    targetPath = params.item.sourceProjectPath;
    spawn('explorer.exe', [targetPath], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, targetPath };
  }

  if (params.mode !== 'vault' && params.item) {
    targetPath = params.resolvedFilePath || params.item.folderPath;
  }

  if (params.mode === 'folder' || params.mode === 'vault') {
    const isFile = fs.existsSync(targetPath) && fs.statSync(targetPath).isFile();
    const args = isFile ? ['/select,', targetPath] : [targetPath];
    spawn('explorer.exe', args, { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, targetPath };
  }

  if (params.mode === 'blender') {
    const exe = params.settings.blenderPath || 'D:\\Blender\\blender.exe';
    if (!fs.existsSync(exe)) throw new Error(`未找到 Blender: ${exe}`);
    spawn(exe, [targetPath], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, targetPath };
  }

  if (params.mode === 'godot') {
    const exe = params.settings.godotPath;
    if (!exe || !fs.existsSync(exe)) throw new Error(`未找到 Godot: ${exe || '未配置'}`);
    const isDir = fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
    const args = isDir ? ['--path', targetPath, '--editor'] : [targetPath];
    spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, targetPath };
  }

  spawn('cmd.exe', ['/c', 'start', '""', targetPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
  return { ok: true, targetPath };
}

export async function openNativeFileDialog(kind: 'files' | 'folder', title?: string): Promise<string[]> {
  const folderDesc = (title || '选择要导入游戏素材库的文件夹').replace(/"/g, '');
  const fileTitle = (title || '选择要导入游戏素材库的文件').replace(/"/g, '');
  const script =
    kind === 'folder'
      ? [
          'Add-Type -AssemblyName System.Windows.Forms',
          '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
          `$dlg.Description = "${folderDesc}"`,
          '$dlg.UseDescriptionForTitle = $true',
          'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
        ].join('; ')
      : [
          'Add-Type -AssemblyName System.Windows.Forms',
          '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
          `$dlg.Title = "${fileTitle}"`,
          '$dlg.Multiselect = $true',
          '$dlg.Filter = "所有文件 (*.*)|*.*"',
          'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $dlg.FileNames | ForEach-Object { Write-Output $_ } }',
        ].join('; ');

  return await new Promise<string[]>((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', script], {
      windowsHide: true,
    });
    let stdout = '';
    child.stdout.on('data', (d) => {
      stdout += String(d);
    });
    child.on('close', () => {
      const lines = stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      resolve(lines);
    });
    child.on('error', () => resolve([]));
  });
}

export async function copyUtf8ToWindowsClipboard(text: string): Promise<void> {
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  const ps = `$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')); Set-Clipboard -Value $txt`;
  await new Promise<void>((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], {
      windowsHide: true,
    });
    let err = '';
    child.stderr.on('data', (d) => {
      err += String(d);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(err.trim() || `Set-Clipboard exited with code ${code}`));
    });
  });
}
