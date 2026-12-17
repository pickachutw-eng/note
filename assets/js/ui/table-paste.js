export function normalizePastedTableRows(rows){
  const cleanRows = rows
    .map(row => row.map(cell => String(cell || '').replace(/\u00a0/g, ' ').replace(/\s+$/g, '').replace(/^\s+/g, '')))
    .filter(row => row.some(cell => cell.trim()));
  if (!cleanRows.length) return [];
  const width = Math.max(...cleanRows.map(row => row.length));
  return cleanRows.map(row => Array.from({length: width}, (_, i) => row[i] || ''));
}
export function buildEditableHtmlTable(rows, escapeHtml){
  const normalized = normalizePastedTableRows(rows);
  if (!normalized.length) return '';
  const header = normalized[0];
  const body = normalized.slice(1);
  return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${header.map(cell => `<th>${escapeHtml(cell)}</th>`).join('')}</tr></thead><tbody>${body.map(row => `<tr>${row.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p><br></p>`;
}
export function extractTableRowsFromHtml(html){
  if (!html || !/<table[\s>]/i.test(html)) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return [];
  return Array.from(table.querySelectorAll('tr')).map(tr => Array.from(tr.querySelectorAll('th,td')).map(cell => cell.innerText || cell.textContent || ''));
}
export function extractTableRowsFromPlainText(text){
  const raw = String(text || '').replace(/\r\n?/g, '\n').trimEnd();
  const lines = raw.split('\n').filter(line => line.trim());
  if (lines.length < 2 || !lines.some(line => line.includes('\t'))) return [];
  return lines.map(line => line.split('\t'));
}
