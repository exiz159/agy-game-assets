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
  mode: 'folder' | 'default' | 'blender' | 'vault' | 'source_project';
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

  spawn('cmd.exe', ['/c', 'start', '""', targetPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
  return { ok: true, targetPath };
}

export async function openNativeFileDialog(
  kind: 'files' | 'folder',
  title?: string,
  initialDir?: string,
): Promise<string[]> {
  const defaultTitle = kind === 'folder' ? '选择要导入游戏素材库的文件夹' : '选择要导入游戏素材库的文件';
  const titleB64 = Buffer.from((title || defaultTitle).trim(), 'utf8').toString('base64');
  const validInitDir = initialDir && fs.existsSync(initialDir) ? initialDir : '';
  const initDirB64 = validInitDir ? Buffer.from(validInitDir, 'utf8').toString('base64') : '';

  const ownerSetup = [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    `$titleTxt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${titleB64}'))`,
    initDirB64
      ? `$initDir = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${initDirB64}'))`
      : '$initDir = ""',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.ShowInTaskbar = $false',
    '$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow',
    '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
    '$owner.Opacity = 0',
    '$owner.Size = New-Object System.Drawing.Size(1, 1)',
    '$owner.Show()',
    '$owner.Activate()',
  ];

  const dialogBody =
    kind === 'folder'
      ? [
          '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
          '$dlg.Description = $titleTxt',
          '$dlg.UseDescriptionForTitle = $true',
          'if ($initDir -and (Test-Path $initDir)) { $dlg.SelectedPath = $initDir }',
          'try {',
          '  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {',
          '    Write-Output ([System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($dlg.SelectedPath)))',
          '  }',
          '} finally { $owner.Close(); $owner.Dispose() }',
        ]
      : [
          '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
          '$dlg.Title = $titleTxt',
          '$dlg.Multiselect = $true',
          '$dlg.Filter = "All Files (*.*)|*.*"',
          'if ($initDir -and (Test-Path $initDir)) { $dlg.InitialDirectory = $initDir }',
          'try {',
          '  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {',
          '    $dlg.FileNames | ForEach-Object { Write-Output ([System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($_))) }',
          '  }',
          '} finally { $owner.Close(); $owner.Dispose() }',
        ];

  const script = [...ownerSetup, ...dialogBody].join('; ');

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
        .filter(Boolean)
        .map((b64) => {
          try {
            return Buffer.from(b64, 'base64').toString('utf8').trim();
          } catch {
            return '';
          }
        })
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
