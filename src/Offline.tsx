import { useEffect, useState } from 'react';
import { fetchOfferedPacks, installPack, listPacks, packSize, removePack, type PackInfo } from './packs';

const megabytes = (pack: PackInfo) => `${Math.round(packSize(pack) / 1e6)} MB`;

export function Offline() {
  const [saved, setSaved] = useState<PackInfo[]>();
  const [offered, setOffered] = useState<PackInfo[]>();
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [message, setMessage] = useState('');

  useEffect(() => {
    void listPacks().then(setSaved);
    fetchOfferedPacks().then(setOffered, (error) => {
      console.warn(error);
      setOffered([]);
    });
  }, []);

  const download = async (pack: PackInfo) => {
    const { id, name } = pack;
    setMessage('');
    setProgress((p) => ({ ...p, [id]: 0 }));
    try {
      await installPack(pack, (fraction) => setProgress((p) => ({ ...p, [id]: fraction })));
      setMessage(`${name} is ready to use without a connection.`);
    } catch (error) {
      console.error(error);
      setMessage(`Could not download ${name}. Check your connection and free space, then try again.`);
    }
    setProgress(({ [id]: _done, ...rest }) => rest);
    setSaved(await listPacks());
  };

  const remove = async (pack: PackInfo) => {
    if (!confirm(`Remove the offline map of ${pack.name}? You can download it again later.`)) return;
    await removePack(pack.id);
    setSaved(await listPacks());
    setMessage('');
  };

  // Areas on this device stay listed when the server can't be reached.
  const areas = new Map([...(saved ?? []), ...(offered ?? [])].map((p) => [p.id, p.name]));

  return (
    <section aria-labelledby="offline-title">
      <h2 id="offline-title">Offline areas</h2>
      <p className="muted">
        Streets, trails and elevation stored on this device. They work with the Trail map base, Relief,
        Marked trails, Hillshade and Contour lines.
      </p>
      <ul className="map-list">
        {[...areas].map(([id, name]) => {
          const have = saved?.find((p) => p.id === id);
          const offer = offered?.find((p) => p.id === id);
          const update = have && offer && offer.version > have.version;
          const fraction = progress[id];
          return (
            <li key={id}>
              <div className="map-text">
                <span className="map-name-plain">{name}</span>
                <span className="muted">
                  {fraction !== undefined ? `Downloading ${Math.round(fraction * 100)}%`
                    : have ? `On this device, ${megabytes(have)}, map data from ${have.version.slice(0, 10)}`
                      : offer && megabytes(offer)}
                </span>
                {fraction !== undefined && <progress value={fraction} aria-label={`Downloading ${name}`} />}
              </div>
              <div className="actions">
                {(!have || update) && (
                  <button disabled={!offer || !saved || fraction !== undefined} onClick={() => offer && download(offer)}>
                    {update ? 'Update' : 'Download'}
                  </button>
                )}
                {have && fraction === undefined && <button onClick={() => remove(have)}>Remove</button>}
              </div>
            </li>
          );
        })}
      </ul>
      {saved && offered && areas.size === 0 && <p className="muted">No areas can be downloaded right now. Check your connection.</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
