// Preserve pre-existing inert states, including the authentication gate.
export function suspendDataControls(app) {
  const roots = [
    app,
    document.querySelector('.topbar'),
    document.getElementById('cardWindowLayer'),
    document.getElementById('cardWindowDock'),
  ].filter(Boolean);
  const previous = roots.map((element) => element.inert);
  for (const element of roots) element.inert = true;
  return () => roots.forEach((element, index) => (element.inert = previous[index]));
}
