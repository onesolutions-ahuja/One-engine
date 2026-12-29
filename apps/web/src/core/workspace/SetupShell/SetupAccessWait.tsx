import * as React from 'react';

/** Shown while the server says what this person may open in Setup. It never waits without a way out. */
export function SetupAccessWait() {
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 12_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <section className="setup-card" role="status">Checking Setup permissions…
    {slow && <p>The server has not answered yet.{' '}
      <button type="button" className="btn btn-small" onClick={() => window.location.reload()}>Try again</button></p>}</section>;
}
