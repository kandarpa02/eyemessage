import { createClient } from '@/lib/supabase/server'
import type { Tables } from '@/types/database'

export type ChatMessage = Tables<'messages'>

export type MessageCursor = {
  createdAt: string
  id: string
}

export const MESSAGE_PAGE_SIZE = 50

/**
 * Keyset pagination on (created_at, id) descending, returned oldest-first so the
 * UI can render without re-sorting. `before` is the oldest message already shown.
 */
export async function listMessages(
  conversationId: string,
  options: { before?: MessageCursor; limit?: number } = {},
): Promise<ChatMessage[]> {
  const supabase = await createClient()
  const limit = options.limit ?? MESSAGE_PAGE_SIZE

  let query = supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)

  if (options.before) {
    const { createdAt, id } = options.before
    query = query.or(
      `created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${id})`,
    )
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)

  if (error || !data) return []

  return data.reverse()
}

export async function getMessageById(
  messageId: string,
): Promise<ChatMessage | null> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('messages')
    .select('*')
    .eq('id', messageId)
    .maybeSingle()

  return data
}
