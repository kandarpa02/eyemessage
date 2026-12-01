import Link from 'next/link'

import { signOut } from '@/app/actions/auth'
import { Avatar } from '@/components/Avatar'
import { NewConversation } from '@/components/conversations/NewConversation'
import {
  listConversationSummaries,
  listParticipants,
  type ConversationSummary,
  type Participant,
} from '@/lib/data/conversations'
import { getMyProfile } from '@/lib/data/profiles'
import { requireUser } from '@/lib/auth'

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
})
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
})

function formatWhen(iso: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()

  return sameDay ? timeFormat.format(date) : dateFormat.format(date)
}

function conversationTitle(
  summary: ConversationSummary,
  participants: Participant[],
  meId: string,
) {
  if (summary.type === 'group') {
    return summary.title ?? 'Group conversation'
  }

  const other = participants.find((participant) => participant.userId !== meId)

  return other?.profile.display_name ?? 'Unknown conversation'
}

function previewText(summary: ConversationSummary) {
  const message = summary.lastMessage
  if (!message) return 'No messages yet'

  if (message.messageType === 'image') return 'Photo'
  if (message.messageType === 'file') return 'Attachment'
  if (message.content === null) return 'Message deleted'

  return message.content
}

export default async function InboxPage() {
  const user = await requireUser()
  const profile = await getMyProfile()
  const summaries = await listConversationSummaries()
  const participants = await listParticipants(
    summaries.map((summary) => summary.conversationId),
  )

  const participantsByConversation = new Map<string, Participant[]>()
  for (const participant of participants) {
    const list = participantsByConversation.get(participant.conversationId) ?? []
    list.push(participant)
    participantsByConversation.set(participant.conversationId, list)
  }

  return (
    <main className="shell">
      <header className="app-header">
        <span className="brand">
          <span className="brand-mark" aria-hidden>
            ✳
          </span>
          eyemessage
        </span>

        <div className="nav-actions">
          <Link className="btn btn-ghost" href="/settings">
            Settings
          </Link>
          <Link href="/settings" aria-label="Your profile">
            <Avatar profile={profile} size="sm" />
          </Link>
          <form action={signOut}>
            <button type="submit" className="btn btn-ghost">
              Sign out
            </button>
          </form>
        </div>
      </header>

      <div className="stack">
        <NewConversation />

        <section className="card conversation-list" aria-label="Conversations">
          {summaries.length === 0 ? (
            <div className="pad center muted stack" style={{ gap: 6 }}>
              <p>No conversations yet.</p>
              <p className="small">
                Search for someone above to start a private conversation.
              </p>
            </div>
          ) : (
            summaries.map((summary) => {
              const conversationParticipants =
                participantsByConversation.get(summary.conversationId) ?? []
              const other =
                conversationParticipants.find(
                  (participant) => participant.userId !== user.id,
                )?.profile ?? null

              return (
                <Link
                  key={summary.conversationId}
                  className="conversation-row"
                  href={`/c/${summary.conversationId}`}
                >
                  <Avatar profile={other} />

                  <span className="conversation-body">
                    <span className="conversation-title">
                      <strong>
                        {conversationTitle(summary, conversationParticipants, user.id)}
                      </strong>
                      <span className="muted tiny">
                        {formatWhen(
                          summary.lastMessage?.createdAt ?? summary.updatedAt,
                        )}
                      </span>
                    </span>
                    <span className="conversation-title">
                      <span className="conversation-preview muted small">
                        {previewText(summary)}
                      </span>
                      {summary.unreadCount > 0 ? (
                        <span className="badge">
                          {summary.unreadCount > 99 ? '99+' : summary.unreadCount}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </Link>
              )
            })
          )}
        </section>

        <p className="muted tiny center">
          Signed in as {user.email ?? 'unknown'} · @{profile?.username ?? 'profile'}
        </p>
      </div>
    </main>
  )
}
