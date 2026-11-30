// Only the parent owns the running state; every fresh Polaris window starts off.
let running = false;
const status = document.getElementById('status');
const setRunning = value => {
  running = value;
  document.body.dataset.vis = value ? 'on' : 'off';
  for (const id of ['refresh', 'corpus', 'reveal']) document.getElementById(id).disabled = !value;
  status.textContent = value ? 'Loading private capture…' : 'Read-only · offline';
};
setRunning(false);
document.getElementById('visStart').onclick = () => parent.postMessage({type:'ppis-sea-start'}, location.origin);
document.getElementById('visKill').onclick = () => {
  setRunning(false);
  parent.postMessage({type:'ppis-sea-stop'}, location.origin);
};
// DETAILS toggle — collapses the right rail so the graph takes the full width; state persists locally
const detailsOpen=()=>{try{return localStorage.getItem('ppis-details')!=='no'}catch{return true}};
const setDetails=()=>{document.body.dataset.details=detailsOpen()?'yes':'no';parent.postMessage({type:'ppis-details',open:detailsOpen()},'*');requestAnimationFrame(()=>requestAnimationFrame(()=>window.dispatchEvent(new Event('resize'))));};
setDetails();
document.querySelector('#detailsToggle').onclick=()=>{try{localStorage.setItem('ppis-details',detailsOpen()?'no':'yes')}catch{}setDetails();};
// Accept data only from the trusted same-origin Polaris parent, never another window.
let started = false;
window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== location.origin) return;
  if (event.data?.type === 'ppis-sea-state') { setRunning(event.data.running === true); return; }
  if (!running) return;
  if (event.data?.type === 'ppis-sea-busy') {
    document.getElementById('refresh').disabled = event.data.busy;
    if (event.data.busy) status.textContent = 'Reading owner memory…';
    return;
  }
  if (event.data?.type !== 'ppis-snapshot') return;
  if (event.data.error) {
    document.getElementById('status').textContent = event.data.error;
    return;
  }
  if (started) { location.reload(); return; }
  try {
    const text = event.data.snapshot;
    const prefix = 'window.PPIS_SNAPSHOT=';
    if (typeof text !== 'string' || !text.startsWith(prefix) || !text.trimEnd().endsWith(';')) throw new Error();
    const data = JSON.parse(text.trimEnd().slice(prefix.length, -1));
    let corpus = 'current';
    try { if (localStorage.getItem('ppis-visualization-corpus') === 'full') corpus = 'full'; } catch {}
    const selected = data.views ? data.views[corpus] : data;
    if (!Array.isArray(selected?.records)) throw new Error();
    window.PPIS_SNAPSHOT = selected;
    window.PPIS_CORPUS = data.views ? corpus : 'current';
    const selector = document.getElementById('corpus');
    selector.value = window.PPIS_CORPUS;
    selector.onchange = () => {
      if (!data.views && selector.value === 'full') {
        selector.value = 'current';
        document.getElementById('status').textContent = 'Use Refresh from memory once to capture the full database.';
        return;
      }
      try { localStorage.setItem('ppis-visualization-corpus', selector.value); location.reload(); }
      catch { document.getElementById('status').textContent = 'Dataset selection could not be saved.'; }
    };
    const script = document.createElement('script');
    script.src = 'viewer.js'; document.head.append(script); started = true;
  } catch {
    document.getElementById('status').textContent = 'Private capture could not be loaded. Use Refresh from memory.';
  }
});
parent.postMessage({type:'ppis-sea-ready'}, location.origin);
