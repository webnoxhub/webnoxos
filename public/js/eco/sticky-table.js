// Keeps a table's header row in view while the rows scroll.
// The table gets its own scrolling space under the page header, so the header can hold its place at
// the top of it. Scroll back up and everything sits where it was.
export function stickyTableHead(wrap) {
  if (!wrap) return () => {};
  wrap.classList.add('head-sticky');
  const topbar = document.querySelector('.topbar');
  const pageHead = document.querySelector('.content > .page-head');
  let queued = false, last = -1;

  function fit() {
    queued = false;
    if (!wrap.isConnected) return;
    // never let the table start above the page header, however far the page itself has scrolled
    const floor = (topbar?.getBoundingClientRect().bottom || 0) + (pageHead?.offsetHeight || 0);
    const top = Math.max(wrap.getBoundingClientRect().top, floor);
    // stop right above the footer, so the rows reach the bottom and the page has no empty strip to scroll into
    const foot = document.querySelector('.app-foot')?.offsetHeight || 0;
    const h = Math.round(window.innerHeight - top - foot - 4);
    const want = h > 260 ? h : 0;
    if (Math.abs(want - last) < 2) return;
    last = want;
    wrap.style.maxHeight = want ? want + 'px' : '';
  }
  const ask = () => { if (!queued) { queued = true; requestAnimationFrame(fit); } };

  // scrolling the rows counts as scrolling the page, so the page header slims down the same way
  const tell = () => window.dispatchEvent(new Event('scroll'));
  wrap.addEventListener('scroll', tell, { passive: true });

  ask();
  window.addEventListener('scroll', ask, { passive: true });
  window.addEventListener('resize', ask);
  ask.stop = () => {
    wrap.removeEventListener('scroll', tell);
    window.removeEventListener('scroll', ask);
    window.removeEventListener('resize', ask);
  };
  return ask;   // call it again after the table is redrawn, and ask.stop() when the page closes
}
