import { createClient } from '@/lib/supabase/server'
import { sanitizeSearchTerm } from '@/lib/validation'
import type { Tables } from '@/types/database'

export type Profile = Pick<
  Tables<'profiles'>,
  'id' | 'display_name' | 'username' | 'avatar_url' | 'bio'
>

const PROFILE_COLUMNS = 'id, display_name, username, avatar_url, bio'

export async function getMyId(): Promise<string | null> {
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()

  return (data?.claims?.sub as string | undefined) ?? null
}

export async function getMyProfile(): Promise<Profile | null> {
  const id = await getMyId()
  if (!id) return null

  return getProfileById(id)
}

export async function getProfileById(id: string): Promise<Profile | null> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', id)
    .maybeSingle()

  return data
}

export async function getProfilesByIds(ids: string[]): Promise<Profile[]> {
  if (ids.length === 0) return []

  const supabase = await createClient()
  const { data } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .in('id', ids)

  return data ?? []
}

/** Username-first search, used by the "new conversation" picker. */
export async function searchProfiles(
  term: string,
  limit = 10,
): Promise<Profile[]> {
  const safeTerm = sanitizeSearchTerm(term)
  if (safeTerm.length === 0) return []

  const supabase = await createClient()
  const myId = await getMyId()

  let query = supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .or(
      `username.ilike.%${safeTerm}%,display_name.ilike.%${safeTerm}%`,
    )
    .order('username', { ascending: true })
    .limit(limit)

  if (myId) {
    query = query.neq('id', myId)
  }

  const { data } = await query

  return data ?? []
}
