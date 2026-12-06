export const RETENTION_POLICY_VERSION = 'id-v1';
export const REPORT_RETENTION_HOURS = 30 * 24;
export const REPORT_IDEMPOTENCY_HOURS = 90 * 24;
export const OPERATIONAL_ARCHIVE_MONTHS = 12;
export const OPERATIONAL_REVIEW_YEARS = 5;

export const reportSchedule = {
  expiresAfterHours: REPORT_RETENTION_HOURS,
  idempotencyAfterHours: REPORT_IDEMPOTENCY_HOURS,
} as const;

export function reportExpiry(job: {
  status: string; retention_started_at?: Date | null; finished_at?: Date | null;
}) {
  if (job.status !== 'READY' || !job.retention_started_at || !job.finished_at) return null;
  return new Date(new Date(job.finished_at).getTime() + REPORT_RETENTION_HOURS * 3_600_000);
}

export function isReportExpired(job: Parameters<typeof reportExpiry>[0], now = Date.now()) {
  const expiresAt = reportExpiry(job);
  return expiresAt !== null && expiresAt.getTime() <= now;
}
