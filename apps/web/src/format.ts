import type { LifeEventTime } from '../../../packages/contracts/src/index.ts';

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
    case 'INSTANT':
      return new Date(time.occurredAt).toLocaleString('zh-CN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    case 'INTERVAL':
      return time.rawText;
  }
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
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

export function entryDateForInput(time: LifeEventTime): string {
  switch (time.precision) {
    case 'YEAR':
      return time.startDate.slice(0, 4);
    case 'MONTH':
      return time.startDate.slice(0, 7);
    case 'DAY':
      return time.startDate;
    default:
      return '';
  }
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
