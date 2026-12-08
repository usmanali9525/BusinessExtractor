const $ = (id) => document.getElementById(id);
const MAPS_URL = /^https:\/\/(www\.)?google\.[a-z.]+\/maps/;
const STATE_KEYS = ['results', 'status', 'skipped'];

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// Send a command to the Maps tab, injecting the extractor first if it isn't there yet.
async function send(cmd, { inject = true } = {}) {
  const tab = await activeTab();
  if (!tab || !MAPS_URL.test(tab.url || '')) throw new Error('Open a Google Maps search in this tab first.');
  try {
    return await chrome.tabs.sendMessage(tab.id, { cmd });
  } catch (e) {
    if (!inject) throw e;
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['shared.js', 'content.js'] });
    return await chrome.tabs.sendMessage(tab.id, { cmd });
  }
}

function setRunning(running) {
  $('start').disabled = running;
  $('stop').disabled = !running;
  $('clear').disabled = running;
}

function render({ results = [], status = '', skipped = 0 }) {
  const needs = results.filter((r) => BX.needsWebsite(r.website)).length;
  $('count').textContent = results.length;
  $('leads').textContent = needs;
  $('own').textContent = results.length - needs;
  $('skipped').textContent = skipped;
  $('status').textContent = status;
  const tbody = $('preview');
  tbody.textContent = '';
  for (const r of results.slice(-8).reverse()) {
    const tr = document.createElement('tr');
    for (const v of [r.name, r.phone || '-', BX.websiteType(r.website)]) {
      const td = document.createElement('td');
      td.textContent = v;
      td.title = v;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

// ---- CSV ----
const COLUMNS = [
  ['Business Name', (r) => r.name],
  ['Category', (r) => r.category],
  ['Phone', (r) => r.phone],
  ['Address', (r) => r.address],
  ['Website', (r) => r.website],
  ['Website Type', (r) => BX.websiteType(r.website)],
  ['Needs Website', (r) => (BX.needsWebsite(r.website) ? 'Yes' : 'No')],
  ['Rating', (r) => r.rating],
  ['Reviews', (r) => r.reviews],
  ['Business Status', (r) => r.status],
  ['Google Maps Link', (r) => r.mapsUrl],
  ['Search Query', (r) => r.query],
  ['Collected On', (r) => r.collectedAt],
];

function csvCell(v) {
  const s = v === undefined || v === null || v === '' ? '-' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(results) {
  const lines = [COLUMNS.map(([h]) => h)];
  for (const r of results) lines.push(COLUMNS.map(([, get]) => get(r)));
  return lines.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

function applyFilters(results) {
  const filter = $('filter').value;
  return BX.dedupe(results).filter((r) => {
    if ($('skipClosed').checked && /closed/i.test(r.status || '')) return false;
    if (filter === 'leads') return BX.needsWebsite(r.website);
    if (filter === 'none') return !r.website;
    if (filter === 'own') return !BX.needsWebsite(r.website);
    return true;
  });
}

// ---- Buttons ----
$('start').addEventListener('click', async () => {
  try {
    await send('start');
    setRunning(true);
  } catch (e) {
    $('status').textContent = e.message;
  }
});

$('stop').addEventListener('click', async () => {
  $('stop').disabled = true;
  try {
    await send('stop', { inject: false });
    // Start/Clear re-enable when the extractor reports it has finished (running: false).
    $('status').textContent = 'Stopping…';
  } catch (_) {
    setRunning(false); // extractor isn't there any more (tab reloaded/closed)
  }
});

$('download').addEventListener('click', async () => {
  const { results = [], query = '' } = await chrome.storage.local.get(['results', 'query']);
  const rows = applyFilters(results);
  if (!rows.length) {
    $('status').textContent = results.length ? 'No businesses match the export options.' : 'Nothing to download yet.';
    return;
  }
  // BOM so Excel opens UTF-8 (accents, non-Latin names) correctly.
  const blob = new Blob(['\uFEFF' + toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const suffix = { leads: '-need-website', none: '-no-website', own: '-with-website' }[$('filter').value] || '';
  const date = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `google-maps-${slug || 'businesses'}${suffix}-${date}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  $('status').textContent = `Exported ${rows.length} businesses.`;
});

$('clear').addEventListener('click', async () => {
  if (!confirm('Delete all collected businesses?')) return;
  await chrome.storage.local.set({ results: [], skipped: 0, status: 'Cleared.', query: '' });
});

// Remember export options between popup openings.
for (const id of ['filter', 'skipClosed']) {
  $(id).addEventListener('change', () =>
    chrome.storage.local.set({ exportPrefs: { filter: $('filter').value, skipClosed: $('skipClosed').checked } })
  );
}

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  render(await chrome.storage.local.get(STATE_KEYS));
  if (changes.running) setRunning(changes.running.newValue);
});

(async () => {
  const { exportPrefs } = await chrome.storage.local.get('exportPrefs');
  if (exportPrefs) {
    if ($('filter').querySelector(`option[value="${exportPrefs.filter}"]`)) $('filter').value = exportPrefs.filter;
    $('skipClosed').checked = exportPrefs.skipClosed;
  }
  render(await chrome.storage.local.get(STATE_KEYS));
  try {
    const res = await send('status', { inject: false });
    setRunning(!!res?.running);
  } catch (_) {
    setRunning(false);
  }
})();
