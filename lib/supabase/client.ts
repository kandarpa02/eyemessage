'use client'

import { createBrowserClient } from '@supabase/ssr'

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/lib/env'
import type { Database } from '@/types/database'

let browserClient: ReturnType<typeof createBrowserClient<Database>> | undefined

/**
 * Supabase client for Client Components. `createBrowserClient` already reuses a
 * singleton, but caching it here keeps the reference stable across renders.
 */
export function createClient() {
  browserClient ??= createBrowserClient<Database>(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
  )

  return browserClient
}
