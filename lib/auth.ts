import { redirect } from 'next/navigation'

import { createClient } from '@/lib/supabase/server'

export type SessionUser = {
  id: string
  email: string | null
}

/**
 * Verifies the session with `getClaims()` (signature-checked, refreshes when
 * needed). Never trust `getSession()` for authorisation on the server.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.auth.getClaims()

  if (error || !data?.claims?.sub) {
    return null
  }

  const claims = data.claims as Record<string, unknown>

  return {
    id: claims.sub as string,
    email: typeof claims.email === 'string' ? claims.email : null,
  }
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser()

  if (!user) {
    redirect('/login')
  }

  return user
}
