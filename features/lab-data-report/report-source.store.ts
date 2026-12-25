// What the cumulative report hands its own 回報 button (panels, rows, name
// mode), published while the report is mounted so the header's 回報 panel can
// send the very same 資料錯誤 report. Memory only.
import { create } from 'zustand'
import type { AnalyteNameMode } from '@voho0000/clinical-lab-normalization/display'
import type { LabDataReportPanel } from './components/LabDataReportDialog'

export interface LabDataReportSource {
  panels: readonly LabDataReportPanel[]
  observations: readonly any[]
  nameMode: AnalyteNameMode
}

interface LabDataReportSourceState {
  source: LabDataReportSource | null
  setSource: (source: LabDataReportSource | null) => void
}

export const useLabDataReportSourceStore = create<LabDataReportSourceState>((set) => ({
  source: null,
  setSource: (source) => set({ source }),
}))
