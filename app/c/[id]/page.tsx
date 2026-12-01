import Link from 'next/link'
import { notFound } from 'next/navigation'

import { Avatar } from '@/components/Avatar'
import { ChatView } from '@/components/chat/ChatView'
import { requireUser } from '@/lib/auth'
import {
  getConversationSummary,
  listParticipants,
} from '@/lib/data/conversations'
import { listMessages } from '@/lib/data/messages'
import { getMyProfile } from '@/lib/data/profiles'

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const user = await requireUser()

  const summary = await getConversationSummary(id)
  if (!summary) {
    notFound()
  }

  const [messages, participants, myProfile] = await Promise.all([
    listMessages(id),
    listParticipants([id]),
    getMyProfile(),
  ])

  const others = participants.filter(
    (participant) => participant.userId !== user.id,
  )
  const other = others[0]?.profile ?? null
  const title =
    summary.type === 'group'
      ? (summary.title ?? 'Group conversation')
      : (other?.display_name ?? 'Conversation')
  const subtitle =
    summary.type === 'group'
      ? `${participants.length} participants`
      : other
        ? `@${other.username}`
        : undefined

  return (
    <main className="shell shell-wide" style={{ paddingBottom: 12 }}>
      <div className="card chat-shell">
        <header className="chat-header">
          <Link
            href="/"
            className="btn btn-ghost"
            aria-label="Back to conversations"
          >
            ‹ Inbox
          </Link>

          <Avatar profile={other} size="sm" />

          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: '1rem' }}>{title}</h1>
            {subtitle ? <p className="muted tiny">{subtitle}</p> : null}
          </div>
        </header>

        <ChatView
          conversationId={id}
          currentUserId={user.id}
          currentUserProfile={myProfile}
          participants={others.map((participant) => ({
            userId: participant.userId,
            profile: participant.profile,
          }))}
          initialMessages={messages}
        />
      </div>
    </main>
  )
}
