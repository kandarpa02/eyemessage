'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

import type { Profile } from '@/lib/data/profiles'
import { createClient } from '@/lib/supabase/client'
import { sanitizeSearchTerm } from '@/lib/validation'

const PROFILE_COLUMNS = 'id, display_name, username, avatar_url, bio'

/**
 * Client-side user search + direct conversation creation. Both go straight to
 * Postgres through the publishable key, so RLS and the RPC are the real guard:
 * a user can read public profiles and can only create a conversation with an
 * existing profile.
 */
export function NewConversation() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [results, setResults] = useState<Profile[]>([])
  const [searching, setSearching] = useState(false)
  const [creatingId, setCreatingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const safeTerm = sanitizeSearchTerm(term)

    if (safeTerm.length < 2) {
      setResults([])
      setSearching(false)
      return
    }

    setSearching(true)
    const controller = new AbortController()

    const timeout = setTimeout(async () => {
      const supabase = createClient()
      const { data, error: searchError } = await supabase
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .or(`username.ilike.%${safeTerm}%,display_name.ilike.%${safeTerm}%`)
        .order('username', { ascending: true })
        .limit(10)
        .abortSignal(controller.signal)

      if (controller.signal.aborted) return

      if (searchError) {
        setError(searchError.message)
        setResults([])
      } else {
        setError(null)
        setResults(data ?? [])
      }
      setSearching(false)
    }, 250)

    return () => {
      controller.abort()
      clearTimeout(timeout)
      setSearching(false)
    }
  }, [term])

  async function startConversation(otherUserId: string) {
    setCreatingId(otherUserId)
    setError(null)

    const supabase = createClient()
    const { data, error: rpcError } = await supabase.rpc(
      'create_direct_conversation',
      { p_other_user_id: otherUserId },
    )

    if (rpcError || !data) {
      setError(rpcError?.message ?? 'Could not start the conversation.')
      setCreatingId(null)
      return
    }

    router.push(`/c/${data}`)
    router.refresh()
  }

  return (
    <section className="card pad">
      <div className="spread">
        <div>
          <h2>New conversation</h2>
          <p className="muted small">Find someone by username or display name.</p>
        </div>
        <button
          type="button"
          className={open ? 'btn' : 'btn btn-primary'}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Close' : 'Start'}
        </button>
      </div>

      {open ? (
        <div className="stack" style={{ marginTop: 14 }}>
          <div className="field">
            <label className="label" htmlFor="user-search">
              Search people
            </label>
            <input
              id="user-search"
              className="input"
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder="username or name"
              autoComplete="off"
              autoFocus
            />
          </div>

          {error ? <p className="error">{error}</p> : null}

          {searching ? <p className="muted small">Searching…</p> : null}

          {!searching && sanitizeSearchTerm(term).length >= 2 && results.length === 0 ? (
            <p className="muted small">No matching people.</p>
          ) : null}

          {results.length > 0 ? (
            <ul className="conversation-list" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
              {results.map((profile) => (
                <li key={profile.id} className="conversation-row" style={{ paddingInline: 0 }}>
                  <span className="avatar avatar-sm" aria-hidden>
                    {profile.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={profile.avatar_url} alt="" width={32} height={32} />
                    ) : (
                      profile.display_name.slice(0, 1).toUpperCase()
                    )}
                  </span>
                  <span className="conversation-body">
                    <span className="conversation-title">
                      <strong>{profile.display_name}</strong>
                    </span>
                    <span className="muted small">@{profile.username}</span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={creatingId !== null}
                    onClick={() => startConversation(profile.id)}
                  >
                    {creatingId === profile.id ? 'Opening…' : 'Message'}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
