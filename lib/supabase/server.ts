import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/lib/env'
import type { Database } from '@/types/database'

/**
 * Request-scoped Supabase client for Server Components, Route Handlers and
 * Server Actions. Never reuse it across requests.
 */
export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options)
          }
        } catch {
          // Server Components cannot write cookies. The proxy refreshes the
          // session and forwards the new cookies, so this is expected there.
        }
      },
    },
  })
}
