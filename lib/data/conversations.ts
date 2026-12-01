import { getProfilesByIds, type Profile } from '@/lib/data/profiles'
import { createClient } from '@/lib/supabase/server'
import type { Database, Tables } from '@/types/database'

type ConversationType = Database['public']['Enums']['conversation_type']
type MessageType = Database['public']['Enums']['message_type']

export type LastMessage = {
  id: string
  content: string | null
  messageType: MessageType
  senderId: string
  createdAt: string
}

export type ConversationSummary = {
  conversationId: string
  type: ConversationType
  title: string | null
  updatedAt: string
  lastReadAt: string
  unreadCount: number
  lastMessage: LastMessage | null
}

export type Participant = {
  conversationId: string
  userId: string
  profile: Profile
}

function mapSummary(
  row: Tables<'conversation_summaries'>,
): ConversationSummary | null {
  if (!row.conversation_id || !row.type) return null

  return {
    conversationId: row.conversation_id,
    type: row.type,
    title: row.title,
    updatedAt: row.conversation_updated_at ?? row.last_message_at ?? new Date(0).toISOString(),
    lastReadAt: row.last_read_at ?? new Date(0).toISOString(),
    unreadCount: row.unread_count ?? 0,
    lastMessage:
      row.last_message_id && row.last_message_sender_id && row.last_message_at
        ? {
            id: row.last_message_id,
            content: row.last_message_content,
            messageType: row.last_message_type ?? 'text',
            senderId: row.last_message_sender_id,
            createdAt: row.last_message_at,
          }
        : null,
  }
}

export async function listConversationSummaries(): Promise<
  ConversationSummary[]
> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('conversation_summaries')
    .select('*')
    .order('conversation_updated_at', { ascending: false, nullsFirst: false })

  if (error || !data) return []

  return data
    .map(mapSummary)
    .filter((row): row is ConversationSummary => row !== null)
}

export async function getConversationSummary(
  conversationId: string,
): Promise<ConversationSummary | null> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('conversation_summaries')
    .select('*')
    .eq('conversation_id', conversationId)
    .maybeSingle()

  return data ? mapSummary(data) : null
}

/**
 * Participants (with public profiles) for the given conversations. RLS returns
 * only conversations the caller belongs to. The caller filters / highlights
 * themselves using the returned user ids.
 */
export async function listParticipants(
  conversationIds: string[],
): Promise<Participant[]> {
  if (conversationIds.length === 0) return []

  const supabase = await createClient()
  const { data: rows } = await supabase
    .from('conversation_participants')
    .select('conversation_id, user_id')
    .in('conversation_id', conversationIds)

  if (!rows || rows.length === 0) return []

  const profiles = await getProfilesByIds([
    ...new Set(rows.map((row) => row.user_id)),
  ])
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]))

  return rows.flatMap((row) => {
    const profile = profileById.get(row.user_id)
    if (!profile) return []
    return [
      {
        conversationId: row.conversation_id,
        userId: row.user_id,
        profile,
      },
    ]
  })
}
