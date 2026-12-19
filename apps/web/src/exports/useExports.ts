import { useEffect, useRef, useState } from 'react';
import type { ExportRecord } from '@editor/shared';
import { api, ApiError, json } from '../api';
import { notify } from '../ui/Toast';
import { report, type DocumentSession } from '../workspace/useDocuments';

export const running = (job: ExportRecord) => job.status === 'queued' || job.status === 'running';
export const downloadUrl = (id: string) => `/api/exports/${id}/download`;
const exportDocumentsKey = 'studio-export-documents';
const week = 7 * 24 * 60 * 60 * 1000;
function merge(jobs: ExportRecord[], previous: ExportRecord[]) {
  const ids = new Set(jobs.map((job) => job.id));
  return [...jobs, ...previous.filter((job) => !ids.has(job.id))];
}
export function useExports(documentId?: string) {
  const [jobs, setJobs] = useState<ExportRecord[]>([]);
  const [open, setOpen] = useState(false);
  const [unseen, setUnseen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const opened = useRef(false);
  const preparing = useRef(false);
  const attempt = useRef(0);
  const loaded = useRef(new Set<string>());
  const remembered = useRef<Record<string, number> | undefined>(undefined);
  function show(next: boolean) {
    opened.current = next;
    setOpen(next);
    if (next) setUnseen([]);
  }
  useEffect(() => {
    if (!documentId) return;
    if (!remembered.current) {
      try {
        const saved = JSON.parse(localStorage.getItem(exportDocumentsKey) ?? '{}') as Record<
          string,
          number
        >;
        remembered.current = Object.fromEntries(
          Object.entries(saved).filter(
            ([id, timestamp]) =>
              /^[\w-]+$/.test(id) && Number.isFinite(timestamp) && Date.now() - timestamp < week,
          ),
        );
      } catch {
        remembered.current = {};
      }
    }
    const ids = new Set([documentId, ...Object.keys(remembered.current)]);
    for (const id of ids) {
      if (loaded.current.has(id)) continue;
      loaded.current.add(id);
      void api<ExportRecord[]>(`/api/documents/${id}/exports`)
        .then((incoming) => {
          setJobs((previous) => merge(previous, incoming));
        })
        .catch(() => loaded.current.delete(id));
    }
  }, [documentId]);
  useEffect(() => {
    if (!remembered.current) return;
    for (const job of jobs) {
      const timestamp = Date.parse(job.created_at);
      if (timestamp > (remembered.current[job.document_id] ?? 0))
        remembered.current[job.document_id] = timestamp;
    }
    try {
      localStorage.setItem(exportDocumentsKey, JSON.stringify(remembered.current));
    } catch {
      /* The current export list remains available in memory. */
    }
  }, [jobs]);
  useEffect(() => {
    const active = jobs.filter(running);
    if (!active.length) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => void poll(), Math.min(5000, 800 * 1.5 ** attempt.current));
    };
    async function poll() {
      const results = await Promise.allSettled(
        active.map((job) => api<ExportRecord>(`/api/exports/${job.id}`)),
      );
      if (cancelled) return;
      attempt.current = Math.min(attempt.current + 1, 6);
      const changed: ExportRecord[] = [];
      const expired = new Set<string>();
      results.forEach((result, index) => {
        if (
          result.status === 'rejected' &&
          result.reason instanceof ApiError &&
          result.reason.status === 404
        ) {
          expired.add(active[index].id);
          return;
        }
        if (result.status !== 'fulfilled' || result.value.status === active[index].status) return;
        const job = result.value;
        changed.push(job);
        const title = job.title ?? active[index].title ?? 'Document';
        if (job.status === 'done') {
          if (!opened.current) setUnseen((ids) => [...ids, job.id]);
          notify(`“${title}” is ready`, {
            key: job.id,
            action: {
              label: 'Download',
              href: downloadUrl(job.id),
              onSelect: () => setUnseen((ids) => ids.filter((id) => id !== job.id)),
            },
          });
        } else if (job.status === 'failed') {
          notify(`Export failed for “${title}”`, {
            key: job.id,
            tone: 'error',
            action: { label: 'Show exports', onSelect: () => show(true) },
          });
        }
      });
      if (changed.length || expired.size)
        setJobs((previous) =>
          merge(
            changed,
            previous.filter((job) => !expired.has(job.id)),
          ),
        );
      else schedule();
    }
    schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [jobs]);
  async function start(session: DocumentSession) {
    if (preparing.current) return;
    preparing.current = true;
    setBusy(true);
    try {
      await session.flush();
      const job = await api<ExportRecord>(
        `/api/documents/${session.save.doc.id}/exports`,
        json('POST'),
      );
      attempt.current = 0;
      setJobs((previous) => merge([job], previous));
      notify('Creating PDF. You can keep writing.', { key: job.id, busy: true });
    } catch (error) {
      report(error);
    } finally {
      preparing.current = false;
      setBusy(false);
    }
  }
  async function retry(id: string) {
    try {
      const job = await api<ExportRecord>(`/api/exports/${id}/retry`, json('POST'));
      attempt.current = 0;
      setJobs((previous) => merge([job], previous));
    } catch (error) {
      report(error);
    }
  }
  return { jobs, open, show, busy, unseen, start, retry, pending: jobs.filter(running).length };
}
