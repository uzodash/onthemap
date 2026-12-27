import { useEffect, useState } from 'react';
import { ApiError, call, explain } from './api';
import { isRecipe, saveMap } from './storage';
import type { MapRecipe } from './types';
import { UseMap } from './UseMap';

export function SharedMap({ token }: { token: string }) {
  const [recipe, setRecipe] = useState<MapRecipe>();
  const [problem, setProblem] = useState('');

  useEffect(() => {
    call<{ map: unknown }>(`shared/${encodeURIComponent(token)}`)
      .then(({ map }) => (isRecipe(map) ? setRecipe(map) : setProblem('This map could not be read.')))
      .catch((error) => setProblem(
        error instanceof ApiError && error.status === 404 ? 'This map is no longer shared.' : explain(error),
      ));
  }, [token]);

  if (!recipe) {
    return (
      <main className="home">
        <h1>Shared map</h1>
        <p role="status">{problem || 'Loading the map'}</p>
        <p><a href="#/">See your maps</a></p>
      </main>
    );
  }
  const saveCopy = () => {
    const { parentId: _family, ...rest } = recipe;
    const saved = saveMap({ ...rest, id: crypto.randomUUID(), createdAt: Date.now() });
    location.hash = `#/map/${saved.id}`;
  };
  return <UseMap recipe={recipe} onSaveCopy={saveCopy} />;
}
