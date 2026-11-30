// The native owner desktop is the only snapshot reader; no HTTP memory endpoint.
let memorySeaFrame = document.getElementById('memorySeaFrame');
let visualizationRunning = false; // Deliberately never persisted across Polaris launches.
const sendMemorySea = data => memorySeaFrame.contentWindow.postMessage(data, location.origin);
window.polarisMemorySeaBusy = busy => {
  if (visualizationRunning) sendMemorySea({type:'ppis-sea-busy', busy});
};
window.polarisMemorySeaResult = (snapshot, error) => {
  if (!visualizationRunning) return; // Ignore a capture that finishes after Stop.
  window.polarisMemorySeaBusy(false);
  sendMemorySea({type:'ppis-snapshot', snapshot, error});
};
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== memorySeaFrame.contentWindow) return;
  switch (event.data?.type) {
    case 'ppis-sea-ready':
      sendMemorySea({type:'ppis-sea-state', running:visualizationRunning});
      if (visualizationRunning) polarisCommand('memory-sea:load');
      break;
    case 'ppis-sea-start':
      if (visualizationRunning) return;
      visualizationRunning = true;
      sendMemorySea({type:'ppis-sea-state', running:true});
      polarisCommand('memory-sea:load');
      break;
    case 'ppis-sea-stop': {
      visualizationRunning = false;
      // Removing the frame destroys WebGL, RAF loops and timers in all three renderers.
      const replacement = memorySeaFrame.cloneNode(false);
      replacement.src = memorySeaFrame.contentWindow.location.href;
      memorySeaFrame.replaceWith(replacement);
      memorySeaFrame = replacement;
      break;
    }
    case 'ppis-sea-refresh':
      if (visualizationRunning) polarisCommand('memory-sea:refresh');
      break;
  }
});
