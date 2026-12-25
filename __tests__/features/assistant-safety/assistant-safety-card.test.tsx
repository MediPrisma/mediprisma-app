/**
 * The clinic assistant's AI reminder card on its own (#804, owner 2026-12-21: kept independent so it
 * can move to another page): rendered from its props alone, with no page around it, and styled by
 * its own stylesheet, which defines every colour it uses, light and dark. Synthetic data only.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { AssistantSafetyCard } from '@/features/assistant-safety/components/AssistantSafetyCard'
import type { AssistantSafetyItem } from '@/src/application/stores/assistant-safety.store'

const items: AssistantSafetyItem[] = [
  { text: 'K 6.1 偏高，仍在用 spironolactone', why: '09-20 K 6.1 mmol/L。', severity: 'high', drugs: ['spironolactone'],
    evidence: [
      { text: 'K 6.1', source: 'Observation/obs-k', record: { resourceType: 'Observation', resourceId: 'obs-k', label: 'Potassium 6.1 mmol/L', date: '2026-09-20' } },
      { text: '本次草稿：spironolactone 25 mg', source: 'MedicationRequest/missing' },
    ], unchecked: false },
  { text: 'eGFR 28，metformin 劑量需確認', why: '', severity: 'medium', drugs: ['metformin'], evidence: [], unchecked: true },
]

describe('AssistantSafetyCard, on its own', () => {
  it('shows high severity, keeps medium and low behind one line, and opens 依據 to the record', () => {
    const onNavigate = jest.fn()
    render(<AssistantSafetyCard items={items} isEnglish={false} onNavigate={onNavigate} />)
    const card = screen.getByTestId('assistant-safety-card')
    expect(within(card).getByText('來自門診助理')).toBeInTheDocument()
    expect(within(card).getByText('K 6.1 偏高，仍在用 spironolactone')).toBeInTheDocument()
    expect(within(card).queryByText('eGFR 28，metformin 劑量需確認')).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: /^依據/ }))
    fireEvent.click(within(card).getByRole('button', { name: /Potassium 6\.1 mmol\/L/ }))
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'Observation', resourceId: 'obs-k' }))
    expect(within(card).getByText('本次草稿：spironolactone 25 mg')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('assistant-safety-others'))
    expect(within(card).getByText('eGFR 28，metformin 劑量需確認')).toBeInTheDocument()
    expect(within(card).getByText('依據未核對')).toBeInTheDocument()
  })

  it('folds to its counts from the heading, and comes open for another record', () => {
    const { rerender } = render(<AssistantSafetyCard items={items} isEnglish={false} />)
    const card = screen.getByTestId('assistant-safety-card')
    const heading = screen.getByRole('button', { name: /AI 提醒/ })
    expect(heading).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(heading)
    expect(heading).toHaveAttribute('aria-expanded', 'false')
    expect(heading).toHaveTextContent('高 1・中、低 1')
    expect(within(card).queryByText('K 6.1 偏高，仍在用 spironolactone')).toBeNull()
    expect(screen.queryByTestId('assistant-safety-others')).toBeNull()
    fireEvent.click(heading)
    expect(within(card).getByText('K 6.1 偏高，仍在用 spironolactone')).toBeInTheDocument()
    // Folded for this patient; the next one's reminders are not hidden, and a group with none is not counted.
    fireEvent.click(heading)
    rerender(<AssistantSafetyCard items={[{ ...items[0], text: '下一位的提醒' }]} isEnglish={false} />)
    expect(within(card).getByText('下一位的提醒')).toBeInTheDocument()
    fireEvent.click(heading)
    expect(heading).toHaveTextContent(/高 1$/)
  })

  it('shows only the line to open when there is nothing of high severity', () => {
    render(<AssistantSafetyCard items={items.slice(1)} isEnglish={false} />)
    expect(screen.getByTestId('assistant-safety-others')).toHaveTextContent('中、低嚴重度 1')
    expect(screen.queryByText('eGFR 28，metformin 劑量需確認')).toBeNull()
  })

  it('draws nothing without reminders, and takes the placing page’s class', () => {
    const { container, rerender } = render(<AssistantSafetyCard items={[]} isEnglish={false} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<AssistantSafetyCard items={items} isEnglish={false} className="placed" />)
    expect(screen.getByTestId('assistant-safety-card')).toHaveClass('placed')
  })

  it('defines, light and dark, every colour its stylesheet uses, so it needs no ancestor’s variables', () => {
    const css = readFileSync(path.join(process.cwd(), 'features/assistant-safety/components/AssistantSafetyCard.module.css'), 'utf8')
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]))
    const block = (selector: RegExp) => css.match(selector)?.[1] ?? ''
    const light = block(/^\.aiSection \{([^}]*)\}/m)
    const dark = block(/:global\(\.dark\) \.aiSection \{([^}]*)\}/)
    expect(used.size).toBeGreaterThan(0)
    for (const name of used) {
      expect(`${name}: ${light.includes(`${name}:`)}`).toBe(`${name}: true`)
      expect(`${name} (dark): ${dark.includes(`${name}:`)}`).toBe(`${name} (dark): true`)
    }
  })
})
