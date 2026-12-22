import { DISPLAY_TIMEZONE, type LifeEventTime } from '../../../packages/contracts/src/index.ts';

type DisplayParts = {
  year: string;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function displayParts(value: string | Date): DisplayParts | null {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: DISPLAY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  const year = pick('year');
  const month = Number(pick('month'));
  const day = Number(pick('day'));
  const hour = Number(pick('hour'));
  const minute = Number(pick('minute'));
  if (!year || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }
  return { year, month, day, hour, minute };
}

export function formatEntryTime(time: LifeEventTime): string {
  switch (time.precision) {
    case 'UNKNOWN':
      return '时间待确认';
    case 'YEAR':
      return `${time.startDate.slice(0, 4)} 年`;
    case 'MONTH': {
      const [year, month] = time.startDate.split('-');
      return `${year} 年 ${Number(month)} 月`;
    }
    case 'DAY': {
      const [year, month, day] = time.startDate.split('-');
      return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;
    }
    case 'INSTANT': {
      const parts = displayParts(time.occurredAt);
      if (parts === null) {
        return time.occurredAt;
      }
      const hh = String(parts.hour).padStart(2, '0');
      const mm = String(parts.minute).padStart(2, '0');
      return `${parts.year} 年 ${parts.month} 月 ${parts.day} 日 ${hh}:${mm}`;
    }
    case 'INTERVAL':
      return time.rawText;
  }
}

/**
 * Calendar year used to group entries on the timeline. Must use the same
 * fixed display timezone as `formatEntryTime` and the server-side ordering
 * (`Asia/Shanghai`); undated rows (UNKNOWN and open-start INTERVAL) share the
 * trailing "时间待确认" group because the server sorts them last.
 */
export function entryTimelineYear(time: LifeEventTime): string {
  switch (time.precision) {
    case 'UNKNOWN':
      return '时间待确认';
    case 'INSTANT': {
      const parts = displayParts(time.occurredAt);
      return parts === null ? '时间待确认' : parts.year;
    }
    case 'INTERVAL':
      return time.startDate?.slice(0, 4) ?? '时间待确认';
    default:
      return time.startDate.slice(0, 4);
  }
}

export function formatDateTime(iso: string): string {
  const parts = displayParts(iso);
  if (parts === null) {
    return iso;
  }
  const hh = String(parts.hour).padStart(2, '0');
  const mm = String(parts.minute).padStart(2, '0');
  const mo = String(parts.month).padStart(2, '0');
  const dd = String(parts.day).padStart(2, '0');
  return `${parts.year}-${mo}-${dd} ${hh}:${mm}`;
}

export function formatDate(iso: string): string {
  const parts = displayParts(iso);
  if (parts === null) {
    return iso;
  }
  return `${parts.year} 年 ${parts.month} 月 ${parts.day} 日`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function sensitivityLabel(level: number): string {
  switch (level) {
    case 1:
      return 'S1 内部';
    case 2:
      return 'S2 私人';
    case 3:
      return 'S3 高度敏感';
    case 4:
      return 'S4 禁区';
    default:
      return `S${level}`;
  }
}

export function actionLabel(action: string): string {
  const labels: Record<string, string> = {
    ENTRY_CREATE: '新增记录',
    ENTRY_UPDATE: '更新记录',
    ENTRY_ARCHIVE: '归档至时间轴',
    ENTRY_DELETE: '删除记录',
    DOCUMENT_CREATE: '上传文档',
    DOCUMENT_DOWNLOAD: '下载文档',
    EXPORT_CREATE: '导出数据',
  };
  return labels[action] ?? action;
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
