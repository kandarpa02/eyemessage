import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'

/**
 * OAuth callback (PKCE). Supabase redirects here with ?code=..., which is
 * exchanged for a cookie-based session. The profile itself is created by the
 * `on_auth_user_created` trigger on auth.users.
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const code = url.searchParams.get('code')
  const nextParam = url.searchParams.get('next')
  const next = nextParam?.startsWith('/') ? nextParam : '/'

  if (!code) {
    return NextResponse.redirect(new URL('/login?error=missing_code', url.origin))
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    return NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(error.code ?? 'auth')}`, url.origin),
    )
  }

  return NextResponse.redirect(new URL(next, url.origin))
}
