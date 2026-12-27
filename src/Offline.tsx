import { useCallback, useEffect, useRef, useState } from 'react';
import { explain } from './api';
import { fetchOfferedPacks, fetchOwnAreas, installPack, listPacks, packSize, removePack, type OwnArea, type PackInfo } from './packs';

const megabytes = (pack: PackInfo) => `${Math.round(packSize(pack) / 1e6)} MB`;

interface Props {
  /** Whether the server lets this account choose its own areas. */
  ownAreas: boolean;
  /** Whether the server can do that at all. */
  canChoose: boolean;
}

export function Offline({ ownAreas, canChoose }: Props) {
  const section = useRef<HTMLElement>(null);
  const [own, setOwn] = useState<OwnArea[]>([]);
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

  useEffect(() => {
    if (location.hash === '#/offline') section.current?.scrollIntoView();
    // Again once the lists have loaded, because the page was too short to scroll before.
  }, [!!saved, !!offered, own.length > 0]);

  const download = useCallback(async (pack: PackInfo) => {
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
  }, []);

  useEffect(() => {
    if (!ownAreas) return setOwn([]);
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const pending = new Set<string>();
    const check = async () => {
      try {
        const areas = await fetchOwnAreas();
        if (stopped) return;
        setOwn(areas);
        for (const { id, status, pack } of areas) {
          if (status === 'waiting' || status === 'building') pending.add(id);
          // Finished while this page was open, so whoever asked for it is still waiting.
          else if (pending.delete(id) && pack) void download(pack);
        }
      } catch (error) {
        console.warn('Own areas', explain(error));
      }
      if (!stopped && pending.size > 0) timer = setTimeout(check, 4000);
    };
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [ownAreas, download]);

  const remove = async (pack: PackInfo) => {
    if (!confirm(`Remove the offline map of ${pack.name}? You can download it again later.`)) return;
    await removePack(pack.id);
    setSaved(await listPacks());
    setMessage('');
  };

  // Areas on this device stay listed when the server can't be reached.
  const downloads = [...(offered ?? []), ...own.flatMap((a) => a.pack ?? [])];
  const areas = new Map([...(saved ?? []), ...downloads].map((p) => [p.id, p.name]));
  const unfinished = own.filter((a) => a.status !== 'ready');

  return (
    <section ref={section} aria-labelledby="offline-title">
      <h2 id="offline-title">Offline areas</h2>
      <p className="muted">
        Streets, trails and elevation stored on this device. They work with the Trail map base, Relief,
        Marked trails, Hillshade and Contour lines.
      </p>
      <ul className="map-list">
        {unfinished.map(({ id, name, status }) => (
          <li key={id}>
            <div className="map-text">
              <span className="map-name-plain">{name}</span>
              <span className="muted">
                {status === 'failed' ? 'Could not be prepared. The map sources may be busy, so try again later.'
                  : status === 'waiting' ? 'Waiting for its turn'
                    : 'Being prepared. This takes a minute or two, then the download starts by itself.'}
              </span>
              {status !== 'failed' && <progress aria-label={`Preparing ${name}`} />}
            </div>
          </li>
        ))}
        {[...areas].map(([id, name]) => {
          const have = saved?.find((p) => p.id === id);
          const offer = downloads.find((p) => p.id === id);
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
      {canChoose && <a className="button" href="#/area">Choose your own area</a>}
      {saved && offered && areas.size === 0 && unfinished.length === 0 && <p className="muted">No areas can be downloaded right now. Check your connection.</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
