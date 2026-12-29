import { StrictMode, useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountPage, ResetPassword } from './AccountPage';
import { AdminPage } from './AdminPage';
import { AreaPage } from './AreaPage';
import { DEFAULT_VIEW, availablePresets, blankPreset } from './catalog';
import { Customize } from './Customize';
import { viewOf } from './coverage';
import { DrawPage } from './DrawPage';
import { Home } from './Home';
import { startOpenedFiles } from './opened';
import { OpenedNotice } from './OpenedNotice';
import { listPacks } from './packs';
import { SharedMap } from './SharedMap';
import { getMap } from './storage';
import './styles.css';
import { startSync } from './sync';
import type { MapRecipe, MapView } from './types';
import { UseMap } from './UseMap';

const subscribe = (notify: () => void) => {
  addEventListener('hashchange', notify);
  return () => removeEventListener('hashchange', notify);
};

/** New maps open at the newest downloaded area, or the default place without one. */
function NewMap({ presetId }: { presetId: string }) {
  const [view, setView] = useState<MapView>();
  useEffect(() => {
    void listPacks().then((packs) => {
      const newest = packs.sort((a, b) => b.version.localeCompare(a.version))[0];
      setView(newest ? viewOf(newest.bbox, innerWidth, innerHeight / 2) : DEFAULT_VIEW);
    });
  }, []);
  return view && <NewMapAt presetId={presetId} view={view} />;
}

function NewMapAt({ presetId, view }: { presetId: string; view: MapView }) {
  const [initial] = useState<MapRecipe>(() => {
    const { name, baseId, layers } = availablePresets().find((p) => p.id === presetId) ?? blankPreset();
    const now = Date.now();
    return { id: crypto.randomUUID(), name, baseId, layers, view, createdAt: now, updatedAt: now };
  });
  return <Customize initial={initial} isNew draftId={`new-${presetId}`} />;
}

function App() {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const [, page, id, mode, routeId] = hash.split('/');

  if (page === 'new' && id) return <NewMap key={hash} presetId={id} />;
  if (page === 'area') return <AreaPage />;
  if (page === 'draw') return <DrawPage />;
  if (page === 'admin') return <AdminPage />;
  if (page === 'account') return <AccountPage />;
  if (page === 'reset' && id) return <ResetPassword key={id} token={id} />;
  if (page === 'shared' && id) return <SharedMap key={id} token={id} />;
  if (page === 'map' && id) {
    const recipe = getMap(id);
    if (!recipe) {
      return (
        <main className="home">
          <h1>Map not found</h1>
          <p>It may have been deleted, or saved in another browser.</p>
          <p><a href="#/">See your maps</a></p>
        </main>
      );
    }
    return mode === 'edit'
      ? <Customize key={hash} initial={recipe} isNew={false} draftId={id} />
      : <UseMap key={hash} recipe={recipe} routeId={mode === 'route' ? routeId : undefined} />;
  }
  return <Home />;
}

startSync();
startOpenedFiles();
createRoot(document.getElementById('root')!).render(<StrictMode><App /><OpenedNotice /></StrictMode>);
