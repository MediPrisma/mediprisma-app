'use client'

import type { AiExecutionDiagnosticRecord } from '@/src/shared/utils/ai-execution-diagnostics'
import { buildSummaryReport } from '@/src/shared/utils/summary-diagnostics'
import type { AiReport } from '@/src/shared/contracts/collector-event'
import { collectorNetworkPermission, configuredEndpoint, isCollectorSite } from './collector'
import { captureCollectorAuth } from './collector-auth'

const REQUEST_TIMEOUT_MS = 30_000

/** The given run's records as an AI report body, or null when there is nothing to send. Throws when unbuildable. */
function runReport(records: AiExecutionDiagnosticRecord[], runId: string | undefined, source: AiReport['source'], feedback?: AiReport['feedback']) {
  if (!runId || !isCollectorSite()) return null
  const run = records.filter(record => record.technical?.run_id === runId)
  if (!run.length) return null
  const base = configuredEndpoint()
  if (!base) return null
  const endpoint = base.replace(/\/collector\/v1\/events$/, '/collector/v1/ai-reports')
  return { endpoint, body: buildSummaryReport(run, source, feedback) }
}

/** Never prompts the browser for network permission. True only when the Collector accepted the report. */
async function postReport({ endpoint, body }: { endpoint: string; body: string }): Promise<boolean> {
  const permission = await collectorNetworkPermission(endpoint)
  if (permission?.state !== 'granted') return false
  const token = await (await captureCollectorAuth())?.getToken()
  if (!token || !isCollectorSite()) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body, signal: controller.signal, credentials: 'omit',
      referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
    })
    void response.body?.cancel().catch(() => {})
    return response.status === 200 || response.status === 201
  } finally { clearTimeout(timer) }
}

/**
 * 北榮 entry only (`?site=vghtpe`, /app and /app-hmc): a summary run that failed even after its
 * automatic retry is sent to the in-hospital Collector as an AI report with its prompts and
 * answers, without the 回報問題 preview (owner decision 2026-11-27, Collector D097). Only the given
 * run's records are sent. Never prompts the browser for network permission, never shows UI, and
 * any failure is dropped: it must not affect the summary.
 */
export function sendSummaryFailureReport(records: AiExecutionDiagnosticRecord[], runId: string | undefined): void {
  try {
    const report = runReport(records, runId, 'auto_failure')
    if (report) void postReport(report).catch(() => {})
  } catch { /* An oversized or unbuildable report is dropped; the summary is unaffected. */ }
}

/**
 * A thumbs-down the clinician sent on the displayed summary run: that run, and only that run, goes
 * to the same Collector endpoint as the automatic failure report, with the chosen problem types.
 * Resolves true only when the Collector accepted it, so the caller never claims a report it did not make.
 */
export async function sendSummaryFeedbackReport(records: AiExecutionDiagnosticRecord[], runId: string | undefined,
  feedback: NonNullable<AiReport['feedback']>): Promise<boolean> {
  try {
    const report = runReport(records, runId, 'user_feedback', feedback)
    return report ? await postReport(report) : false
  } catch { return false }
}
