'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function DeleteAccount() {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function deleteAccount() {
    if (confirmation !== 'DELETE') {
      setError('Type DELETE to confirm.')
      return
    }

    setBusy(true)
    setError(null)

    try {
      const response = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      })

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null
        throw new Error(payload?.error ?? 'Could not delete the account.')
      }

      router.replace('/login')
      router.refresh()
    } catch (caught) {
      setError((caught as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="stack" style={{ gap: 10 }}>
      <p className="muted small">
        Deletes your profile, settings, messages you sent and your memberships. This
        cannot be undone.
      </p>

      {confirming ? (
        <>
          <div className="field">
            <label className="label" htmlFor="delete-confirm">
              Type DELETE to confirm
            </label>
            <input
              id="delete-confirm"
              className="input"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="off"
            />
          </div>

          {error ? <p className="error">{error}</p> : null}

          <div className="row">
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void deleteAccount()}
              disabled={busy}
            >
              {busy ? 'Deleting…' : 'Permanently delete account'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setConfirming(false)
                setConfirmation('')
                setError(null)
              }}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => setConfirming(true)}
          >
            Delete account
          </button>
        </div>
      )}
    </div>
  )
}
