"use client"

import { useEffect, useRef, useState } from 'react'
import { useImportBundle } from './useImportBundle'
import { useAuth } from '@/src/application/providers/auth.provider'
import { useAudience } from '@/src/application/providers/audience.provider'
import { useBetaFeatures } from '@/src/application/hooks/use-beta-features.hook'
import { getEnabledRightPanelFeatures } from '@/src/shared/config/right-panel-registry'
import { useRightPanel } from '@/src/application/providers/right-panel.provider'
import { usePatient } from '@/src/application/hooks/patient/use-patient-query.hook'
import { useEmbedViewStore } from '@/src/application/stores/embed-view.store'
import { useAssistantSafetyStore } from '@/src/application/stores/assistant-safety.store'
import { handoffCache } from '../services/handoff-cache'
import { embeddedSafetyItems } from '../services/embedded-safety-items'
import {
  EMBED_READY,
  EMBED_RIGHT_TAB_VIEWS,
  EMBED_SOURCE_APP,
  EMBED_VERSION,
  importedReply,
  isAllowedEmbedParent,
  isEmbedImportMessage,
  isHandoffHint,
  isEmbedLeftView,
  isEmbedLendSignInMessage,
  isEmbedNavigateMessage,
  isEmbedRightTabView,
  isEmbedSignInMessage,
  isEmbedView,
  lentSignInReply,
  navigatedReply,
  shownMessage,
  shownView,
  signedInReply,
} from '../services/embedded-import'

/**
 * While this app is framed, signs in as the parent page's account when it asks
 * (services/embedded-import.ts), lends the parent this browser's own sign-in
 * when it asks for that instead, and takes a Bundle from an allowlisted parent page
 * (services/embedded-import.ts), imports it through the same path as the
 * import button, and answers with the Patient ids now loaded. Shows the view
 * the parent asks for (the record or one of its tabs, 標準摘要 or 自訂摘要), in
 * the 精簡 mode when it asks for that, and tells it which patient and view are
 * shown whenever either changes. Does nothing when the app is not framed.
 */
export function useEmbeddedImport() {
  const { importFile, loadedPatientIds, warmEmbeddedFile, hasBundle } = useImportBundle()
  const [cache] = useState(handoffCache)
  const { signInAsEmbeddingAccount, lendSignIn, user } = useAuth()
  useEffect(() => {
    if (!hasBundle) cache.clear()
  }, [cache, hasBundle])
  useEffect(() => {
    window.addEventListener('pagehide', cache.clear)
    return () => {
      window.removeEventListener('pagehide', cache.clear)
      cache.clear()
    }
  }, [cache, user?.uid])
  const { revealTab, revealRecord, summaryView } = useRightPanel()
  const { audience, setAudience } = useAudience()
  const { enabled: betaFeaturesEnabled } = useBetaFeatures()
  // The allowlisted parent that handed a record or asked for a view: the only
  // place the frame reports what it shows. Unset, it reports nothing.
  const [parentOrigin, setParentOrigin] = useState<string | null>(null)
  const importRef = useRef({ importFile, loadedPatientIds, signInAsEmbeddingAccount, lendSignIn, revealTab, revealRecord, audience, setAudience, betaFeaturesEnabled })
  useEffect(() => {
    importRef.current = { importFile, loadedPatientIds, signInAsEmbeddingAccount, lendSignIn, revealTab, revealRecord, audience, setAudience, betaFeaturesEnabled }
  }, [importFile, loadedPatientIds, signInAsEmbeddingAccount, lendSignIn, revealTab, revealRecord, audience, setAudience, betaFeaturesEnabled])

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) return
    // The latest record handed over: an earlier one finishing late keeps no AI reminders.
    let latestImport = 0
    const receive = async (event: MessageEvent) => {
      if (event.source !== window.parent || !isAllowedEmbedParent(event.origin, location.origin)) return
      const data: unknown = event.data
      if (isHandoffHint(data)) {
        if (data.type === 'mediprisma:forget') cache.clear()
        else if (data.bundle) cache.warm(data.ticket, data.bundle, warmEmbeddedFile)
        return
      }
      if (isEmbedSignInMessage(data)) {
        cache.clear()
        const reply = (result: Parameters<typeof signedInReply>[1]) => window.parent.postMessage(signedInReply(data.requestId, result), event.origin)
        try {
          await importRef.current.signInAsEmbeddingAccount(data.uid, data.token)
          reply({ ok: true })
        } catch (error) {
          reply({ ok: false, error: error instanceof Error ? error.message : '登入失敗' })
        }
        return
      }
      if (isEmbedLendSignInMessage(data)) {
        const idToken = await importRef.current.lendSignIn().catch(() => null)
        window.parent.postMessage(lentSignInReply(data.requestId, idToken), event.origin)
        return
      }
      if (isEmbedNavigateMessage(data) || isEmbedImportMessage(data)) useEmbedViewStore.getState().setFramed()
      if (isEmbedNavigateMessage(data)) {
        const { view } = data
        if (!isEmbedView(view)) {
          window.parent.postMessage(navigatedReply(data.requestId, { ok: false, error: `沒有「${view.slice(0, 40)}」這個畫面` }), event.origin)
          return
        }
        const embed = useEmbedViewStore.getState()
        // A tab this patient does not have (上次門診 without a hospital visit).
        // Before the record panel is drawn nothing is listed yet; the panel
        // opens the asked tab when it mounts, if it has it.
        const listed = embed.listedLeftTabs
        const missing = isEmbedLeftView(view)
          ? (listed.length > 0 ? !listed.includes(view) : view === 'last-outpatient')
          : isEmbedRightTabView(view) && !embed.listedRightTabs.includes(EMBED_RIGHT_TAB_VIEWS[view])
            // CDSS is the professionals' tab: a 精簡 request turns that view on below, so a
            // browser left on the patient view still has it when Beta is on (#820).
            && !(view === 'cdss' && data.compact && importRef.current.audience !== 'medical'
              && getEnabledRightPanelFeatures('medical', { betaFeaturesEnabled: importRef.current.betaFeaturesEnabled })
                .some((feature) => feature.id === EMBED_RIGHT_TAB_VIEWS.cdss))
            // 安全 likewise: this record's AI reminders open it once the view is on. (The store
            // holds only the loaded record's; the interaction check has not run in the patient view.)
            && !(view === 'safety' && data.compact && importRef.current.audience !== 'medical'
              && useAssistantSafetyStore.getState().items.length > 0)
        if (missing) {
          window.parent.postMessage(navigatedReply(data.requestId, { ok: false, error: `這位病人沒有「${view}」這個畫面` }), event.origin)
          return
        }
        // Only a request that is carried out changes the mode: one answered as
        // not shown leaves the frame exactly as it was.
        if (data.compact !== undefined) embed.setCompact(data.compact)
        // The assistant is used by clinicians only, and 精簡 leaves no switch
        // in the frame: the medical professional's view, always.
        if (data.compact && importRef.current.audience !== 'medical') importRef.current.setAudience('medical')
        if (isEmbedRightTabView(view)) {
          if (view === 'cdss') embed.requestCdssAll()
          importRef.current.revealTab(EMBED_RIGHT_TAB_VIEWS[view])
        } else if (view === 'custom-summary' || view === 'standard-summary') {
          importRef.current.revealTab('medical-summary', { summaryView: view === 'custom-summary' ? 'custom' : 'standard' })
        } else {
          if (isEmbedLeftView(view)) embed.requestLeftTab(view)
          importRef.current.revealRecord()
        }
        setParentOrigin(event.origin)
        const patientIds = await importRef.current.loadedPatientIds().catch(() => [])
        window.parent.postMessage(navigatedReply(data.requestId, { ok: true, view, compact: useEmbedViewStore.getState().compact, patientIds }), event.origin)
        return
      }
      if (!isEmbedImportMessage(data)) return
      const answer = (reply: ReturnType<typeof importedReply>) => window.parent.postMessage(reply, event.origin)
      // The AI reminders belong to the record they came with: none are left from before it.
      const importNumber = ++latestImport
      useAssistantSafetyStore.getState().clear()
      try {
        const file = cache.select(data.ticket, data.bundle, data.filename)
        await importRef.current.importFile(file, typeof data.clinicDoctorId === 'string' ? { clinicDoctorId: data.clinicDoctorId } : undefined)
        const patientIds = await importRef.current.loadedPatientIds()
        const safety = importNumber === latestImport ? embeddedSafetyItems(data.safetyItems, data.bundle, patientIds) : undefined
        if (safety) useAssistantSafetyStore.getState().set(safety.patientId, safety.items)
        setParentOrigin(event.origin)
        answer({ ...importedReply(data.requestId, { ok: true, patientIds }), ...(data.ticket ? { canPrepare: true } : {}) })
      } catch (error) {
        cache.clear()
        answer(importedReply(data.requestId, { ok: false, error: error instanceof Error ? error.message : '匯入失敗' }))
      }
    }
    window.addEventListener('message', receive)
    // Tells the parent the listener is in place; carries nothing of any patient.
    window.parent.postMessage({ source: EMBED_SOURCE_APP, type: EMBED_READY, version: EMBED_VERSION }, '*')
    return () => window.removeEventListener('message', receive)
  }, [cache, warmEmbeddedFile])

  useReportShown(parentOrigin, summaryView, loadedPatientIds)
}

/**
 * Tells the parent which patient and which view the frame shows, each time
 * either changes, so it can check both against its own tab and patient.
 */
function useReportShown(parentOrigin: string | null, summaryView: 'standard' | 'custom', loadedPatientIds: () => Promise<string[]>) {
  const panel = useEmbedViewStore((state) => state.panel)
  const rightTab = useEmbedViewStore((state) => state.rightTab)
  const detailOpen = useEmbedViewStore((state) => state.detailOpen)
  const leftTab = useEmbedViewStore((state) => state.leftTab)
  const { patient } = usePatient()
  const view = shownView({ panel, leftTab, rightTab, summaryView, detailOpen })
  const patientKey = patient?.id ?? null
  useEffect(() => {
    if (!parentOrigin || typeof window === 'undefined' || window.parent === window) return
    let cancelled = false
    void loadedPatientIds().catch(() => []).then((patientIds) => {
      if (!cancelled) window.parent.postMessage(shownMessage(view, patientIds), parentOrigin)
    })
    return () => { cancelled = true }
  }, [parentOrigin, view, patientKey, loadedPatientIds])
}

/** Mounts the embedded import once for the whole app; renders nothing. */
export function EmbeddedImportBridge() {
  useEmbeddedImport()
  return null
}
