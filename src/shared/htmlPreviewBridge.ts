/**
 * Shared HTML preview bridge injected into both local HTTP previews (`previewHttp.ts`)
 * and `srcDoc` fallback previews (`MediaAndVfxViewer.tsx`) so both channels stay 100% identical.
 *
 * Capabilities:
 * 1. Early `<head>` shim forcing WebGL `preserveDrawingBuffer: true` so `设封面` never captures blank frames.
 * 2. Early `window.VaultControls.register(controls, onChange)` API so inline scripts can register custom parameters at any point.
 * 3. Mouse-wheel forwarding (`vault:iframe-wheel`) for host-level HD zoom.
 * 4. `vault:capture-cover` canvas snapshot responder for one-click HTML asset cover generation.
 */

const VAULT_HEAD_BRIDGE_SCRIPT = `<script data-vault-head-bridge="1">
(function(){
  if (window.__vaultHeadBridge) return;
  window.__vaultHeadBridge = true;
  try {
    var origGetContext = HTMLCanvasElement.prototype.getContext;
    if (typeof origGetContext === 'function') {
      HTMLCanvasElement.prototype.getContext = function(type, attrs) {
        if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
          var merged = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
          return origGetContext.call(this, type, merged);
        }
        return origGetContext.call(this, type, attrs);
      };
    }
  } catch (_) {}

  window.__vaultControlHandler = null;
  window.VaultControls = {
    register: function(controls, onChange) {
      window.__vaultControlHandler = typeof onChange === 'function' ? onChange : null;
      try {
        window.parent.postMessage({ type: 'vault:register-controls', controls: controls || [] }, '*');
      } catch (_) {}
    }
  };
})();
</script>`;

const VAULT_BODY_BRIDGE_SCRIPT = `<script data-vault-wheel-bridge="1">
(function(){
  if (window.__vaultWheelBridge) return;
  window.__vaultWheelBridge = true;

  if (!window.VaultControls) {
    window.__vaultControlHandler = null;
    window.VaultControls = {
      register: function(controls, onChange) {
        window.__vaultControlHandler = typeof onChange === 'function' ? onChange : null;
        try {
          window.parent.postMessage({ type: 'vault:register-controls', controls: controls || [] }, '*');
        } catch (_) {}
      }
    };
  }

  function findBestCanvas() {
    var list = Array.prototype.slice.call(document.querySelectorAll('canvas'));
    var best = null;
    var bestArea = 0;
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (!c || c.width <= 0 || c.height <= 0) continue;
      var rect = c.getBoundingClientRect();
      var visArea = rect.width > 0 && rect.height > 0 ? rect.width * rect.height : 0;
      var area = visArea > 0 ? visArea : c.width * c.height * 0.01;
      if (area > bestArea) {
        bestArea = area;
        best = c;
      }
    }
    return best;
  }

  window.addEventListener('message', function(ev) {
    if (!ev || !ev.data) return;
    if (ev.data.type === 'vault:control-change' && typeof window.__vaultControlHandler === 'function') {
      try { window.__vaultControlHandler(ev.data.id, ev.data.value); } catch (_) {}
      return;
    }
    if (ev.data.type === 'vault:capture-cover') {
      var reqId = ev.data.reqId || '';
      requestAnimationFrame(function() {
        try {
          var target = findBestCanvas();
          if (!target) {
            window.parent.postMessage({
              type: 'vault:cover-captured',
              reqId: reqId,
              error: '当前交互页中未检测到可截图的 Canvas 画布'
            }, '*');
            return;
          }
          var maxSide = 1280;
          var tw = target.width;
          var th = target.height;
          var dataUrl = '';
          if (tw > maxSide || th > maxSide) {
            var ratio = Math.min(maxSide / tw, maxSide / th);
            var out = document.createElement('canvas');
            out.width = Math.max(1, Math.round(tw * ratio));
            out.height = Math.max(1, Math.round(th * ratio));
            var ctx = out.getContext('2d');
            if (ctx) {
              ctx.drawImage(target, 0, 0, out.width, out.height);
              dataUrl = out.toDataURL('image/png');
            }
          }
          if (!dataUrl) {
            dataUrl = target.toDataURL('image/png');
          }
          var base64 = dataUrl.split(',')[1] || '';
          if (!base64) {
            window.parent.postMessage({
              type: 'vault:cover-captured',
              reqId: reqId,
              error: '导出画布 PNG 失败'
            }, '*');
            return;
          }
          window.parent.postMessage({
            type: 'vault:cover-captured',
            reqId: reqId,
            base64: base64,
            width: tw,
            height: th
          }, '*');
        } catch (err) {
          window.parent.postMessage({
            type: 'vault:cover-captured',
            reqId: reqId,
            error: (err && err.message) ? err.message : '画布截图失败（可能包含跨域受限资源）'
          }, '*');
        }
      });
    }
  });

  window.addEventListener('wheel', function(e){
    var el = e.target;
    while (el && el !== document.body && el !== document.documentElement) {
      if (el instanceof Element) {
        var cs = window.getComputedStyle(el);
        var oy = cs.overflowY;
        if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 4 && !e.ctrlKey) {
          return;
        }
      }
      el = el.parentElement;
    }
    e.preventDefault();
    try {
      window.parent.postMessage({ type: 'vault:iframe-wheel', deltaY: e.deltaY, ctrlKey: !!e.ctrlKey }, '*');
    } catch (_) {}
  }, { passive: false, capture: true });
})();
</script>`;

export function injectVaultHtmlBridge(html: string): string {
  if (!html) return html;
  let out = html;

  if (!out.includes('data-vault-head-bridge="1"')) {
    if (/<head(\s[^>]*)?>/i.test(out)) {
      out = out.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n${VAULT_HEAD_BRIDGE_SCRIPT}`);
    } else if (/<html(\s[^>]*)?>/i.test(out)) {
      out = out.replace(/<html(\s[^>]*)?>/i, (m) => `${m}\n${VAULT_HEAD_BRIDGE_SCRIPT}`);
    } else {
      out = `${VAULT_HEAD_BRIDGE_SCRIPT}\n${out}`;
    }
  }

  if (!out.includes('data-vault-wheel-bridge="1"')) {
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, `${VAULT_BODY_BRIDGE_SCRIPT}\n</body>`);
    } else if (/<\/html>/i.test(out)) {
      out = out.replace(/<\/html>/i, `${VAULT_BODY_BRIDGE_SCRIPT}\n</html>`);
    } else {
      out = `${out}\n${VAULT_BODY_BRIDGE_SCRIPT}`;
    }
  }

  return out;
}
