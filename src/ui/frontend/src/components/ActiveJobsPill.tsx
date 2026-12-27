import { useEffect, useRef, useState } from 'react';
import { Activity, Square } from 'lucide-react';
import type { JobStatus } from '../api';
import type { Text } from '../i18n';
import type { UiStrings } from '../i18n/uiStrings';

export type ActiveJobsPillProps = {
  jobs: readonly JobStatus[];
  onStopJob(jobId: string, force: boolean): void;
  t: Text;
  u: UiStrings;
};

function jobStatusText(status: string, u: UiStrings): string {
  if (status === 'preparing') return u.jobPreparing;
  if (status === 'stopping') return u.jobStopping;
  return u.jobRunning;
}

export function ActiveJobsPill({ jobs, onStopJob, t, u }: ActiveJobsPillProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (jobs.length === 0) setOpen(false);
  }, [jobs.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (jobs.length === 0) return null;

  return <div className="active-jobs-wrap" ref={wrapRef}>
    <button
      type="button"
      className="active-jobs-pill"
      data-testid="active-jobs-btn"
      aria-haspopup="menu"
      aria-expanded={open}
      title={u.activeJobsTitle}
      onClick={() => setOpen((prev) => !prev)}
    >
      <Activity size={12} />
      <span>{u.activeJobs}: {jobs.length}</span>
    </button>
    {open && <div className="active-jobs-menu" role="menu" aria-label={u.activeJobsTitle} data-testid="active-jobs-menu">
      <div className="active-jobs-head">{u.activeJobsTitle}</div>
      {jobs.map((job) => {
        const label = job.label || t.runNameHint;
        const folder = job.dir.split(/[\\/]/).at(-1) || job.dir;
        const stopping = job.status === 'stopping';
        return <div key={job.jobId} className="active-jobs-row" data-testid={`active-job-${job.jobId}`}>
          <div className="active-jobs-info">
            <strong className="mono">{label}</strong>
            <span className="muted">{folder} · {job.mode} · {jobStatusText(job.status, u)}</span>
          </div>
          <button
            type="button"
            className="icon-btn stop"
            data-testid={`stop-job-${job.jobId}`}
            disabled={stopping}
            title={u.stopJob}
            aria-label={u.stopJob}
            onClick={() => onStopJob(job.jobId, false)}
          >
            <Square size={12} />
          </button>
        </div>;
      })}
    </div>}
  </div>;
}
