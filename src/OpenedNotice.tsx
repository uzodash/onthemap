import { setOpenedMessage, useOpenedMessage } from './opened';

/** What happened to a file opened from another app, on whichever page is showing. */
export function OpenedNotice() {
  const message = useOpenedMessage();
  return (
    <div role="status">
      {message && (
        <div className="opened">
          <p>{message}</p>
          <button onClick={() => setOpenedMessage('')}>Close</button>
        </div>
      )}
    </div>
  );
}
