'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'

import type { Profile } from '@/lib/data/profiles'
import { createClient } from '@/lib/supabase/client'
import { MESSAGE_MAX_LENGTH } from '@/lib/validation'

type ChatMessage = {
  id: string
  conversation_id: string
  sender_id: string
  content: string | null
  message_type: 'text' | 'image' | 'file' | 'system'
  created_at: string
  updated_at: string
  edited_at: string | null
  deleted_at: string | null
}

type ParticipantLookup = {
  userId: string
  profile: Profile
}

const PAGE_SIZE = 50
const TYPING_THROTTLE_MS = 2000
const TYPING_VISIBLE_MS = 3500

function timeLabel(iso: string) {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso))
}

function mergeMessage(list: ChatMessage[], message: ChatMessage) {
  const index = list.findIndex((item) => item.id === message.id)
  if (index === -1) return [...list, message]

  const next = list.slice()
  next[index] = message
  return next
}

export function ChatView({
  conversationId,
  currentUserId,
  currentUserProfile,
  participants,
  initialMessages,
}: {
  conversationId: string
  currentUserId: string
  currentUserProfile: Profile | null
  participants: ParticipantLookup[]
  initialMessages: ChatMessage[]
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [hasEarlier, setHasEarlier] = useState(
    initialMessages.length === PAGE_SIZE,
  )
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [typingNames, setTypingNames] = useState<string[]>([])

  const typingSentAt = useRef(0)
  const typingTimeouts = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const typingChannel = useRef<RealtimeChannel | null>(null)
  const scrollAnchor = useRef<HTMLDivElement | null>(null)

  const nameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const participant of participants) {
      map.set(participant.userId, participant.profile.display_name)
    }
    if (currentUserProfile) {
      map.set(currentUserId, currentUserProfile.display_name)
    }
    return map
  }, [participants, currentUserId, currentUserProfile])

  const markRead = useCallback(async () => {
    const supabase = createClient()
    // Server-side timestamp: a skewed browser clock must not leave messages unread.
    await supabase.rpc('mark_conversation_read', { p_conversation_id: conversationId })
  }, [conversationId])

  useEffect(() => {
    void markRead()
  }, [markRead])

  // New / edited messages (soft deletes arrive as UPDATE with content = null).
  useEffect(() => {
    const supabase = createClient()

    const channel = supabase
      .channel(`messages:${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const message = payload.new as ChatMessage
          setMessages((current) => mergeMessage(current, message))

          if (message.sender_id !== currentUserId) {
            void markRead()
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const message = payload.new as ChatMessage
          setMessages((current) => mergeMessage(current, message))
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [conversationId, currentUserId, markRead])

  // Ephemeral typing indicators (no database records).
  useEffect(() => {
    const supabase = createClient()
    const timeouts = typingTimeouts.current

    const channel = supabase
      .channel(`typing:${conversationId}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const userId = (payload as { user_id?: string }).user_id
        if (!userId || userId === currentUserId) return

        const name = nameById.get(userId) ?? 'Someone'

        setTypingNames((current) =>
          current.includes(name) ? current : [...current, name],
        )

        const existing = timeouts.get(userId)
        if (existing) clearTimeout(existing)

        timeouts.set(
          userId,
          setTimeout(() => {
            setTypingNames((current) => current.filter((item) => item !== name))
            timeouts.delete(userId)
          }, TYPING_VISIBLE_MS),
        )
      })
      .subscribe()

    typingChannel.current = channel

    return () => {
      typingChannel.current = null
      void supabase.removeChannel(channel)
      for (const timeout of timeouts.values()) clearTimeout(timeout)
      timeouts.clear()
      setTypingNames([])
    }
  }, [conversationId, currentUserId, nameById])

  useEffect(() => {
    scrollAnchor.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  function broadcastTyping() {
    const now = Date.now()
    if (now - typingSentAt.current < TYPING_THROTTLE_MS) return
    typingSentAt.current = now

    void typingChannel.current?.send({
      type: 'broadcast',
      event: 'typing',
      payload: { user_id: currentUserId },
    })
  }

  async function sendMessage() {
    const content = draft.trim()
    if (!content || sending) return

    setSending(true)
    setError(null)

    const supabase = createClient()
    const { data, error: insertError } = await supabase
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender_id: currentUserId,
        content,
        message_type: 'text',
      })
      .select('*')
      .single()

    if (insertError || !data) {
      setError(insertError?.message ?? 'Could not send the message.')
      setSending(false)
      return
    }

    setMessages((current) => mergeMessage(current, data as ChatMessage))
    setDraft('')
    setSending(false)
    void markRead()
  }

  async function saveEdit(message: ChatMessage) {
    const content = editDraft.trim()
    if (!content) return

    const supabase = createClient()
    const now = new Date().toISOString()
    const { data, error: updateError } = await supabase
      .from('messages')
      .update({ content, edited_at: now, updated_at: now })
      .eq('id', message.id)
      .select('*')
      .single()

    if (updateError || !data) {
      setError(updateError?.message ?? 'Could not edit the message.')
      return
    }

    setMessages((current) => mergeMessage(current, data as ChatMessage))
    setEditingId(null)
    setEditDraft('')
  }

  async function deleteMessage(message: ChatMessage) {
    const supabase = createClient()
    const now = new Date().toISOString()
    const { data, error: updateError } = await supabase
      .from('messages')
      .update({ content: null, deleted_at: now, updated_at: now })
      .eq('id', message.id)
      .select('*')
      .single()

    if (updateError || !data) {
      setError(updateError?.message ?? 'Could not delete the message.')
      return
    }

    setMessages((current) => mergeMessage(current, data as ChatMessage))
  }

  async function loadEarlier() {
    if (loadingEarlier) return
    const oldest = messages[0]
    if (!oldest) return

    setLoadingEarlier(true)
    setError(null)

    const supabase = createClient()
    const { data, error: pageError } = await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .or(
        `created_at.lt.${oldest.created_at},and(created_at.eq.${oldest.created_at},id.lt.${oldest.id})`,
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PAGE_SIZE)

    if (pageError) {
      setError(pageError.message)
      setLoadingEarlier(false)
      return
    }

    const page = ((data ?? []) as ChatMessage[]).slice().reverse()
    setHasEarlier(page.length === PAGE_SIZE)
    setMessages((current) => {
      const existing = new Set(current.map((message) => message.id))
      return [...page.filter((message) => !existing.has(message.id)), ...current]
    })
    setLoadingEarlier(false)
  }

  const typingLabel =
    typingNames.length === 0
      ? ''
      : typingNames.length === 1
        ? `${typingNames[0]} is typing…`
        : `${typingNames.slice(0, 2).join(' and ')} are typing…`

  return (
    <div className="chat-body">
      <div className="messages">
        {hasEarlier ? (
          <button
            type="button"
            className="btn btn-ghost load-earlier"
            onClick={loadEarlier}
            disabled={loadingEarlier}
          >
            {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
          </button>
        ) : null}

        {messages.length === 0 ? (
          <p className="muted small center" style={{ marginTop: 32 }}>
            No messages yet. Say hello.
          </p>
        ) : null}

        {messages.map((message) => {
          const own = message.sender_id === currentUserId
          const deleted = message.deleted_at !== null

          return (
            <div
              key={message.id}
              className={`message-row ${own ? 'own' : 'other'}`}
            >
              {editingId === message.id ? (
                <div className="stack" style={{ gap: 8, width: '100%' }}>
                  <textarea
                    className="textarea"
                    value={editDraft}
                    onChange={(event) => setEditDraft(event.target.value)}
                    maxLength={MESSAGE_MAX_LENGTH}
                    aria-label="Edit message"
                  />
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setEditingId(null)
                        setEditDraft('')
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => saveEdit(message)}
                    >
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className={`bubble ${deleted ? 'deleted' : ''}`}>
                    {deleted ? 'Message deleted' : message.content}
                  </div>

                  <div className="message-meta">
                    <span>{timeLabel(message.created_at)}</span>
                    {message.edited_at && !deleted ? <span>edited</span> : null}

                    {own && !deleted ? (
                      <span className="message-actions">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(message.id)
                            setEditDraft(message.content ?? '')
                          }}
                        >
                          Edit
                        </button>
                        <button type="button" onClick={() => deleteMessage(message)}>
                          Delete
                        </button>
                      </span>
                    ) : null}
                  </div>
                </>
              )}
            </div>
          )
        })}

        <div ref={scrollAnchor} />
      </div>

      <p className="typing" aria-live="polite">
        {typingLabel}
      </p>

      {error ? (
        <p className="error" style={{ padding: '0 16px 8px' }}>
          {error}
        </p>
      ) : null}

      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault()
          void sendMessage()
        }}
      >
        <label className="sr-only" htmlFor="message-input">
          Message
        </label>
        <textarea
          id="message-input"
          className="textarea"
          placeholder="Message"
          value={draft}
          maxLength={MESSAGE_MAX_LENGTH}
          rows={1}
          onChange={(event) => {
            setDraft(event.target.value)
            void broadcastTyping()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              void sendMessage()
            }
          }}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={sending || draft.trim().length === 0}
        >
          {sending ? 'Sending…' : 'Send'}
        </button>
      </form>
    </div>
  )
}
