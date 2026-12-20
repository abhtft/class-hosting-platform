// CSV downloads through the export API (docs/EXPORTS.md): the server returns one page at a time; the browser joins them, adds a byte-order
// mark so Excel reads UTF-8 (Hindi names, rupee signs) and saves the file. The same steps as web/exports.js.
import { api } from './api';

export async function collectExport(name: string, params: Record<string, string | undefined> = {}, onProgress: (n: number, total: number) => void = () => {}) {
  let csv = '';
  let rows = 0;
  let offset = 0;
  for (;;) {
    const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)), offset: String(offset) } as Record<string, string>);
    const page = await api<{ csv: string; rows: number; total: number; next: number | null }>(`/api/admin/exports/${name}?${q}`, { role: 'teacher' });
    csv += page.csv;
    rows += page.rows;
    onProgress(rows, page.total);
    if (page.next == null) return { csv, rows };
    offset = page.next;
  }
}

export const csvName = (name: string, today = new Date()) => `${name}-${today.toISOString().slice(0, 10)}.csv`;

export function saveCsv(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: csvName(name) });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
