import { StrictMode, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountPage, ResetPassword } from './AccountPage';
import { AdminPage } from './AdminPage';
import { DEFAULT_VIEW, availablePresets, blankPreset } from './catalog';
import { Customize } from './Customize';
import { Home } from './Home';
import { SharedMap } from './SharedMap';
import { getMap } from './storage';
import './styles.css';
import { startSync } from './sync';
import type { MapRecipe } from './types';
import { UseMap } from './UseMap';

const subscribe = (notify: () => void) => {
  addEventListener('hashchange', notify);
  return () => removeEventListener('hashchange', notify);
};

function NewMap({ presetId }: { presetId: string }) {
  const [initial] = useState<MapRecipe>(() => {
    const { name, baseId, layers } = availablePresets().find((p) => p.id === presetId) ?? blankPreset();
    const now = Date.now();
    return { id: crypto.randomUUID(), name, baseId, layers, view: DEFAULT_VIEW, createdAt: now, updatedAt: now };
  });
  return <Customize initial={initial} isNew draftId={`new-${presetId}`} />;
}

function App() {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const [, page, id, mode] = hash.split('/');

  if (page === 'new' && id) return <NewMap key={hash} presetId={id} />;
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
      : <UseMap key={hash} recipe={recipe} />;
  }
  return <Home />;
}

startSync();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
