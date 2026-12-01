'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

import type { Profile } from '@/lib/data/profiles'
import { createClient } from '@/lib/supabase/client'
import {
  BIO_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  describeError,
  validateBio,
  validateDisplayName,
  validateUsername,
} from '@/lib/validation'

export function ProfileForm({
  profile,
  email,
}: {
  profile: Profile
  email: string | null
}) {
  const router = useRouter()
  const [displayName, setDisplayName] = useState(profile.display_name)
  const [username, setUsername] = useState(profile.username)
  const [bio, setBio] = useState(profile.bio ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    setStatus(null)

    const validationError =
      validateDisplayName(displayName) ||
      validateUsername(username) ||
      validateBio(bio)

    if (validationError) {
      setError(validationError)
      return
    }

    setSaving(true)

    const supabase = createClient()
    const { data, error: updateError } = await supabase
      .from('profiles')
      .update({
        display_name: displayName.trim(),
        username,
        bio: bio.trim() === '' ? null : bio.trim(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', profile.id)
      .select('id')
      .maybeSingle()

    setSaving(false)

    if (updateError) {
      setError(describeError(updateError))
      return
    }

    if (!data) {
      setError('Profile could not be updated. Are you signed in?')
      return
    }

    setStatus('Profile saved.')
    router.refresh()
  }

  return (
    <form className="stack" onSubmit={save}>
      <div className="field">
        <label className="label" htmlFor="display-name">
          Display name
        </label>
        <input
          id="display-name"
          className="input"
          value={displayName}
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          onChange={(event) => setDisplayName(event.target.value)}
          autoComplete="name"
        />
      </div>

      <div className="field">
        <label className="label" htmlFor="username">
          Username
        </label>
        <input
          id="username"
          className="input"
          value={username}
          maxLength={30}
          onChange={(event) => setUsername(event.target.value.toLowerCase())}
          autoComplete="username"
          spellCheck={false}
        />
        <p className="muted tiny">
          3–30 characters. Lowercase letters, numbers and underscores. Must be unique.
        </p>
      </div>

      <div className="field">
        <label className="label" htmlFor="email">
          Email
        </label>
        <input id="email" className="input" value={email ?? ''} disabled readOnly />
        <p className="muted tiny">Managed by your Google account. Read-only here.</p>
      </div>

      <div className="field">
        <label className="label" htmlFor="bio">
          Bio
        </label>
        <textarea
          id="bio"
          className="textarea"
          value={bio}
          maxLength={BIO_MAX_LENGTH}
          onChange={(event) => setBio(event.target.value)}
          placeholder="A short line about you (optional)"
        />
        <p className="muted tiny">
          {bio.length}/{BIO_MAX_LENGTH}
        </p>
      </div>

      {error ? <p className="error">{error}</p> : null}
      {status ? <p className="success">{status}</p> : null}

      <div>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </div>
    </form>
  )
}
