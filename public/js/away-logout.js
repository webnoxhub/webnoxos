// Signs a person out after they have been away from this tab for a while.
// Staying on the app keeps the session open as long as they like; only time spent on another tab, window or app counts.
export const AWAY_MINUTES = 30;   // change this number to make the wait longer or shorter

export function watchAway(onTimeout, minutes = AWAY_MINUTES) {
  const limit = minutes * 60_000;
  let awayAt = 0, timer = null, fired = false;
  const fire = () => { if (fired) return; fired = true; clearTimeout(timer); onTimeout(); };
  const onChange = () => {
    if (document.visibilityState === 'hidden') {
      awayAt = Date.now();
      clearTimeout(timer);
      timer = setTimeout(fire, limit);
    } else {
      clearTimeout(timer);
      // a sleeping laptop or a throttled background tab may not have run the timer, so check the clock too
      if (awayAt && Date.now() - awayAt >= limit) fire();
      awayAt = 0;
    }
  };
  document.addEventListener('visibilitychange', onChange);
  return () => { document.removeEventListener('visibilitychange', onChange); clearTimeout(timer); };
}
