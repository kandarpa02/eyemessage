import { createClient } from '@/lib/supabase/server'
import type { Tables } from '@/types/database'

export type UserSettings = Tables<'user_settings'>

export async function getMySettings(): Promise<UserSettings | null> {
  const supabase = await createClient()
  const { data: claims } = await supabase.auth.getClaims()
  const userId = claims?.claims?.sub

  if (!userId) return null

  const { data } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  return data
}
