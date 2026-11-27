import type { EcosystemSnapshot, LiveUnitState } from '../types/transit';

const STORAGE_KEY = 'efisat_avl_pro_snapshot_v1';
const CHANNEL_NAME = 'efisat_avl_pro_live_sync_v1';

export type SyncPacket =
  | { type: 'SNAPSHOT_UPDATED'; senderId: string; snapshot: EcosystemSnapshot }
  | { type: 'LIVE_UNITS_SYNC'; senderId: string; units: LiveUnitState[] };

export function saveSnapshot(snapshot: EcosystemSnapshot): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota warnings
  }
}

export function loadSnapshot(): EcosystemSnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EcosystemSnapshot;
    if (!parsed || !Array.isArray(parsed.lines) || !Array.isArray(parsed.ramales)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedSnapshot(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function createSyncChannel(onMessage: (packet: SyncPacket) => void): {
  post: (packet: SyncPacket) => void;
  close: () => void;
} {
  if (typeof BroadcastChannel === 'undefined') {
    return { post: () => {}, close: () => {} };
  }
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event) => {
    if (event.data && typeof event.data === 'object') {
      onMessage(event.data as SyncPacket);
    }
  };
  return {
    post: (packet) => {
      try {
        channel.postMessage(packet);
      } catch {
        // ignore closed channel errors
      }
    },
    close: () => channel.close(),
  };
}

export function triggerJsonDownload(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerCsvDownload(filename: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
