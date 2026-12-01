'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

import type { UserSettings } from '@/lib/data/settings'
import { createClient } from '@/lib/supabase/client'
import { describeError } from '@/lib/validation'

type Theme = 'light' | 'dark' | 'system'

export function SettingsForm({
  settings,
  userId,
}: {
  settings: UserSettings | null
  userId: string
}) {
  const router = useRouter()
  const [theme, setTheme] = useState<Theme>(
    (settings?.theme as Theme | undefined) ?? 'system',
  )
  const [notifications, setNotifications] = useState(
    settings?.notifications_enabled ?? true,
  )
  const [sound, setSound] = useState(settings?.notification_sound ?? true)
  const [presence, setPresence] = useState(settings?.show_online_presence ?? true)
  const [readReceipts, setReadReceipts] = useState(
    settings?.read_receipts_enabled ?? true,
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    setStatus(null)

    const supabase = createClient()
    const { error: upsertError } = await supabase.from('user_settings').upsert(
      {
        user_id: userId,
        theme,
        notifications_enabled: notifications,
        notification_sound: sound,
        show_online_presence: presence,
        read_receipts_enabled: readReceipts,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    )

    setSaving(false)

    if (upsertError) {
      setError(describeError(upsertError))
      return
    }

    setStatus('Preferences saved.')
    router.refresh()
  }

  return (
    <form className="stack" onSubmit={save}>
      <div className="field">
        <label className="label" htmlFor="theme">
          Appearance
        </label>
        <select
          id="theme"
          className="select"
          value={theme}
          onChange={(event) => setTheme(event.target.value as Theme)}
        >
          <option value="system">System default</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </div>

      <hr className="divider" />

      <h2 className="small">Notifications</h2>

      <label className="row small">
        <input
          type="checkbox"
          checked={notifications}
          onChange={(event) => setNotifications(event.target.checked)}
        />
        Enable notifications
      </label>

      <label className="row small">
        <input
          type="checkbox"
          checked={sound}
          onChange={(event) => setSound(event.target.checked)}
        />
        Play a sound for new messages
      </label>

      <hr className="divider" />

      <h2 className="small">Privacy</h2>

      <label className="row small">
        <input
          type="checkbox"
          checked={presence}
          onChange={(event) => setPresence(event.target.checked)}
        />
        Show when I am online
      </label>

      <label className="row small">
        <input
          type="checkbox"
          checked={readReceipts}
          onChange={(event) => setReadReceipts(event.target.checked)}
        />
        Send read receipts
      </label>

      {error ? <p className="error">{error}</p> : null}
      {status ? <p className="success">{status}</p> : null}

      <div>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save preferences'}
        </button>
      </div>
    </form>
  )
}
