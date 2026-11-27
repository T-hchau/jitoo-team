// Page entry. Feature 1: confirm the server is reachable.
const status = document.getElementById('server-status');

fetch('/api/health')
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
  .then(() => { status.textContent = 'server ok'; })
  .catch(() => { status.textContent = 'server unreachable'; });
