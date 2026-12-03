// No content scripts or app CSS changes. Use the browser's native tab zoom.
globalThis.setTestPageZoom = async (url, factor) => {
  const tabs = await chrome.tabs.query({ url });
  if (tabs.length !== 1) throw new Error(`Expected one app tab, found ${tabs.length}`);
  const id = tabs[0].id;
  await chrome.tabs.setZoomSettings(id, { mode: "automatic", scope: "per-tab" });
  await chrome.tabs.setZoom(id, factor);
  return chrome.tabs.getZoom(id);
};
