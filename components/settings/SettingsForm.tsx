'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

import type { UserSettings } from '@/lib/data/settings'
import { playNotificationSound, unlockAudio } from '@/lib/notifications/sound'
import { createClient } from '@/lib/supabase/client'
import { describeError } from '@/lib/validation'

type Theme = 'light' | 'dark' | 'system'
type PermissionState = NotificationPermission | 'unsupported'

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
  const [permission, setPermission] = useState<PermissionState>('unsupported')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    setPermission(
      typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
    )
  }, [])

  /**
   * Must be called from a user gesture the first time. Returns whether the
   * browser will actually show notifications.
   */
  async function requestNotificationPermission(): Promise<boolean> {
    if (typeof Notification === 'undefined') {
      setPermission('unsupported')
      return false
    }

    if (Notification.permission === 'granted') {
      setPermission('granted')
      return true
    }

    if (Notification.permission === 'denied') {
      setPermission('denied')
      return false
    }

    const result = await Notification.requestPermission()
    setPermission(result)
    return result === 'granted'
  }

  async function toggleNotifications(next: boolean) {
    setError(null)
    setStatus(null)

    if (!next) {
      setNotifications(false)
      return
    }

    const granted = await requestNotificationPermission()
    setNotifications(granted)

    if (!granted) {
      setError(
        'Notifications were not enabled. Allow them in your browser’s site settings, then try again.',
      )
    }
  }

  function testSound() {
    setError(null)
    unlockAudio()
    void playNotificationSound()
  }

  async function testNotification() {
    setError(null)

    const granted = await requestNotificationPermission()
    if (!granted) {
      setError('Notifications are blocked by your browser.')
      return
    }

    try {
      new Notification('eyemessage', { body: 'Notifications are working.' })
    } catch {
      setError('This browser cannot show notifications.')
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    setStatus(null)

    let notificationsEnabled = notifications

    if (notificationsEnabled) {
      const granted = await requestNotificationPermission()
      if (!granted) {
        notificationsEnabled = false
        setNotifications(false)
      }
    }

    const supabase = createClient()
    const preferences = {
      theme,
      notifications_enabled: notificationsEnabled,
      notification_sound: sound,
      show_online_presence: presence,
      read_receipts_enabled: readReceipts,
      updated_at: new Date().toISOString(),
    }

    // Update first, insert only if the signup trigger never made the row. This
    // avoids an upsert, which would also try to write user_id (a column users
    // are not granted UPDATE on) on the conflict path.
    const { data: updatedRows, error: updateError } = await supabase
      .from('user_settings')
      .update(preferences)
      .eq('user_id', userId)
      .select('user_id')

    let saveError = updateError

    if (!saveError && (updatedRows ?? []).length === 0) {
      const { error: insertError } = await supabase
        .from('user_settings')
        .insert({ user_id: userId, ...preferences })

      // Another tab may have created the row between the two calls.
      if (insertError?.code === '23505') {
        const { error: retryError } = await supabase
          .from('user_settings')
          .update(preferences)
          .eq('user_id', userId)
        saveError = retryError
      } else {
        saveError = insertError
      }
    }

    setSaving(false)

    if (saveError) {
      setError(describeError(saveError))
      return
    }

    setStatus(
      notifications && !notificationsEnabled
        ? 'Preferences saved. Notifications stay off until your browser allows them.'
        : 'Preferences saved.',
    )
    router.refresh()
  }

  const permissionLabel =
    permission === 'granted'
      ? 'Browser permission granted.'
      : permission === 'denied'
        ? 'Blocked in your browser’s site settings.'
        : permission === 'unsupported'
          ? 'This browser does not support notifications.'
          : 'Browser permission not requested yet.'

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
          onChange={(event) => void toggleNotifications(event.target.checked)}
        />
        Enable browser notifications
      </label>

      <p className="muted tiny">{permissionLabel}</p>

      <label className="row small">
        <input
          type="checkbox"
          checked={sound}
          onChange={(event) => setSound(event.target.checked)}
        />
        Play a sound for new messages
      </label>

      <div className="row">
        <button type="button" className="btn btn-ghost" onClick={testSound}>
          Test sound
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => void testNotification()}
        >
          Test notification
        </button>
      </div>

      <p className="muted tiny">
        Notifications work while eyemessage is open in a tab, including in the
        background.
      </p>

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
