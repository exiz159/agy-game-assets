import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { AppPayload } from '../shared/types.js';
import { createVaultApp, readHostCaps, syncHostTheme } from './bridge.js';
import { InlineCardView } from './components/InlineCardView.js';
import './styles.css';

const CardShell: React.FC = () => {
  const appRef = useRef<App | null>(null);
  const themeRef = useRef<'auto' | 'dark' | 'light'>('auto');
  const [payload, setPayload] = useState<AppPayload | null>(null);
  const [canCallTools, setCanCallTools] = useState(true);

  useEffect(() => {
    document.body.classList.add('inline-card-mode');
    const app = createVaultApp();
    appRef.current = app;

    app.ontoolresult = (result) => {
      const sc = result.structuredContent as AppPayload | undefined;
      if (!sc) return;
      setPayload(sc);
      const tm = sc.themeMode || sc.bootstrap?.settings.themeMode || 'auto';
      themeRef.current = tm;
      syncHostTheme(app, tm);
    };

    app.onhostcontextchanged = () => {
      syncHostTheme(app, themeRef.current);
    };

    void (async () => {
      try {
        await app.connect();
        setCanCallTools(readHostCaps(app).canCallTools);
        syncHostTheme(app, themeRef.current);
      } catch {
        // ignore offline fallback
      }
    })();
  }, []);

  if (!payload || !appRef.current) {
    return null;
  }

  return (
    <InlineCardView
      app={appRef.current}
      title={payload.cardTitle || '游戏素材库'}
      subtitle={payload.cardSubtitle}
      assets={payload.cardAssets || []}
      previewBaseUrl={payload.previewBaseUrl || payload.bootstrap?.previewBaseUrl || ''}
      canCallTools={canCallTools}
    />
  );
};

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<CardShell />);
}
