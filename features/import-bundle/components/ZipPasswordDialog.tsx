// Asks for the 身分證字號 that opens a 健保快易通 encrypted zip.
//
// The value lives only in this component's state, which is mounted only while
// a zip is waiting, and is handed straight to `onSubmit` for decryption. The field is kept away from
// browser/password-manager saving: a plain text field (a password-type field
// makes browsers offer to save it), autocomplete off, no <form> submission.
'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useOptionalLanguage } from '@/src/application/providers/language.provider'

const COPY = {
  'zh-TW': {
    title: '輸入身分證字號',
    description: '健保快易通的檔案以身分證字號加密。只在這台裝置上解開，不儲存也不傳送。',
    label: '身分證字號',
    wrong: '身分證字號不正確，請再確認。',
    cancel: '取消',
    submit: '解開並匯入',
    working: '解開中…',
  },
  en: {
    title: 'Enter your national ID number',
    description: 'Files from the NHI app are locked with your national ID number. It is used on this device only, never saved or sent.',
    label: 'National ID number',
    wrong: 'Incorrect ID number. Please check and try again.',
    cancel: 'Cancel',
    submit: 'Open and import',
    working: 'Opening…',
  },
} as const

interface ZipPasswordDialogProps {
  /** The last attempt used a wrong password. */
  wrong: boolean
  onSubmit: (password: string) => Promise<void>
  onCancel: () => void
}

/** Render only while a zip waits for its password; unmounting drops the typed value. */
export function ZipPasswordDialog({ wrong, onSubmit, onCancel }: ZipPasswordDialogProps) {
  const copy = COPY[useOptionalLanguage()?.locale === 'en' ? 'en' : 'zh-TW']
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  // The error belongs to the value that failed; hide it once the person edits.
  const [edited, setEdited] = useState(false)
  const fieldRef = useRef<HTMLInputElement>(null)
  const showWrong = wrong && !edited

  useEffect(() => {
    if (wrong) fieldRef.current?.focus()
  }, [wrong])

  const submit = async () => {
    if (!value.trim() || busy) return
    setBusy(true)
    try {
      await onSubmit(value)
    } finally {
      setBusy(false)
      setEdited(false)
      fieldRef.current?.focus()
    }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onCancel() }}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <label htmlFor="zip-password" className="sr-only">{copy.label}</label>
          <Input
            ref={fieldRef}
            id="zip-password"
            type="text"
            value={value}
            onChange={(event) => { setValue(event.target.value); setEdited(true) }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void submit() }}
            enterKeyHint="go"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            aria-invalid={showWrong || undefined}
            aria-describedby={showWrong ? 'zip-password-error' : undefined}
            autoFocus
          />
          {showWrong && <p id="zip-password-error" role="alert" className="text-sm text-destructive">{copy.wrong}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>{copy.cancel}</Button>
          <Button onClick={() => { void submit() }} disabled={!value.trim() || busy}>{busy ? copy.working : copy.submit}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
