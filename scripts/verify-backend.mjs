// Live backend verification against the real Supabase project.
//
//   npm run verify
//
// Requires in .env.local (server-side only, never NEXT_PUBLIC_):
//   NEXT_PUBLIC_SUPABASE_URL
//   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
//   SUPABASE_SERVICE_ROLE_KEY
//
// It creates three throwaway Auth users, exercises the real Data/Storage/Realtime
// APIs with their sessions, then deletes them. Email/password sign-in is used for
// the fixtures only; the app's UI has Google as its only sign-in option.

import { createClient } from '@supabase/supabase-js'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!url || !publishableKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local')
  process.exit(1)
}

if (!serviceRoleKey) {
  console.error(
    [
      'Missing SUPABASE_SERVICE_ROLE_KEY in .env.local.',
      'Add the project secret key (Supabase dashboard → Project Settings → API keys)',
      'as SUPABASE_SERVICE_ROLE_KEY. It is server-only and never shipped to the browser.',
    ].join('\n'),
  )
  process.exit(1)
}

const admin = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

// 1x1 transparent PNG
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const results = []
let failures = 0

function check(name, condition, detail) {
  if (condition) {
    results.push(`  PASS  ${name}`)
  } else {
    failures += 1
    results.push(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function section(title) {
  results.push(`\n${title}`)
}

async function expectAnyError(label, promise) {
  const { error } = await promise
  check(label, Boolean(error), error ? undefined : 'operation unexpectedly succeeded')
  return error
}

function newUserClient() {
  return createClient(url, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

async function signIn(email, password) {
  const client = newUserClient()
  const { data, error } = await client.auth.signInWithPassword({ email, password })
  if (error) {
    throw new Error(
      `Email/password sign-in failed (${error.message}). The Email provider must be enabled while running this suite.`,
    )
  }
  return { client, user: data.user }
}

const suffix = Math.random().toString(36).slice(2, 8)
const password = `verify-${crypto.randomUUID()}`
const createdUserIds = []

async function createFixture(label, username) {
  const email = `verify-${label}-${suffix}@example.test`
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: `Verify ${label.toUpperCase()}`,
      user_name: username,
    },
  })
  if (error) throw new Error(`could not create ${label}: ${error.message}`)
  createdUserIds.push(data.user.id)

  const session = await signIn(email, password)
  return { ...session, email }
}

try {
  section('Fixtures')
  const alice = await createFixture('alice', `verify_alice_${suffix}`)
  const bob = await createFixture('bob', `verify_bob_${suffix}`)
  const carol = await createFixture('carol', `verify_carol_${suffix}`)
  check('three Auth users created and signed in', true)

  section('Profiles')
  const { data: aliceProfile, error: profileReadError } = await alice.client
    .from('profiles')
    .select('*')
    .eq('id', alice.user.id)
    .single()

  check('signup trigger created own profile', !profileReadError && Boolean(aliceProfile), profileReadError?.message)
  check('stored username came from OAuth-style metadata', aliceProfile?.username === `verify_alice_${suffix}`)
  check('profiles table does not expose email', aliceProfile ? !('email' in aliceProfile) : false)

  const { data: publicProfile } = await carol.client
    .from('profiles')
    .select('id, display_name, username, avatar_url, bio')
    .eq('id', alice.user.id)
    .maybeSingle()
  check('other users can read public profile fields', Boolean(publicProfile))

  await carol.client
    .from('profiles')
    .update({ display_name: 'Hacked by Carol' })
    .eq('id', alice.user.id)
  const { data: afterAttack } = await alice.client
    .from('profiles')
    .select('display_name')
    .eq('id', alice.user.id)
    .single()
  check("cross-user profile update is blocked (RLS)", afterAttack?.display_name !== 'Hacked by Carol')

  const { data: ownUpdate, error: ownUpdateError } = await alice.client
    .from('profiles')
    .update({ display_name: 'Verify Alice', bio: 'testing', updated_at: new Date().toISOString() })
    .eq('id', alice.user.id)
    .select('display_name, bio')
    .single()
  check('own profile update works', !ownUpdateError && ownUpdate?.bio === 'testing', ownUpdateError?.message)

  await expectAnyError(
    'invalid username is rejected',
    alice.client.from('profiles').update({ username: 'Not Valid!' }).eq('id', alice.user.id),
  )
  await expectAnyError(
    'duplicate username is rejected',
    alice.client.from('profiles').update({ username: `verify_bob_${suffix}` }).eq('id', alice.user.id),
  )

  section('Settings')
  const { data: defaultSettings, error: settingsReadError } = await alice.client
    .from('user_settings')
    .select('*')
    .eq('user_id', alice.user.id)
    .single()
  check(
    'signup trigger created default settings',
    !settingsReadError && Boolean(defaultSettings),
    settingsReadError?.message,
  )

  // The settings form saves by updating every preference column; the owner needs
  // UPDATE privileges on all of them.
  const { data: savedSettings, error: saveSettingsError } = await alice.client
    .from('user_settings')
    .update({
      theme: 'dark',
      notifications_enabled: false,
      notification_sound: false,
      show_online_presence: false,
      read_receipts_enabled: false,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', alice.user.id)
    .select('theme, notifications_enabled, notification_sound, show_online_presence, read_receipts_enabled')
    .single()
  check(
    'settings form full-row update works',
    !saveSettingsError &&
      savedSettings?.theme === 'dark' &&
      savedSettings?.notifications_enabled === false &&
      savedSettings?.notification_sound === false &&
      savedSettings?.show_online_presence === false &&
      savedSettings?.read_receipts_enabled === false,
    saveSettingsError?.message,
  )

  // Self-heal path: if the trigger row ever went missing, the owner must be able
  // to insert it with every preference column.
  await admin.from('user_settings').delete().eq('user_id', bob.user.id)
  const { data: recreatedSettings, error: recreateSettingsError } = await bob.client
    .from('user_settings')
    .insert({
      user_id: bob.user.id,
      theme: 'light',
      notifications_enabled: true,
      notification_sound: true,
      show_online_presence: true,
      read_receipts_enabled: true,
      updated_at: new Date().toISOString(),
    })
    .select('user_id, theme')
    .single()
  check(
    'owner can recreate a missing settings row',
    !recreateSettingsError && recreatedSettings?.user_id === bob.user.id && recreatedSettings?.theme === 'light',
    recreateSettingsError?.message,
  )

  const { data: foreignSettings, error: foreignSettingsError } = await alice.client
    .from('user_settings')
    .insert({
      user_id: carol.user.id,
      theme: 'dark',
      notifications_enabled: false,
      notification_sound: false,
      show_online_presence: false,
      read_receipts_enabled: false,
      updated_at: new Date().toISOString(),
    })
    .select('user_id')
  check(
    'cross-user settings insert is blocked (RLS)',
    Boolean(foreignSettingsError) || (foreignSettings ?? []).length === 0,
    foreignSettingsError?.message,
  )

  const { data: foreignUpdate } = await alice.client
    .from('user_settings')
    .update({ theme: 'dark', updated_at: new Date().toISOString() })
    .eq('user_id', carol.user.id)
    .select('user_id')
  check('cross-user settings update is blocked (RLS)', (foreignUpdate ?? []).length === 0)

  section('Direct conversations')
  const { data: conversationId, error: conversationError } = await alice.client.rpc(
    'create_direct_conversation',
    { p_other_user_id: bob.user.id },
  )
  check('direct conversation created via RPC', Boolean(conversationId), conversationError?.message)

  const { data: conversationIdAgain } = await alice.client.rpc('create_direct_conversation', {
    p_other_user_id: bob.user.id,
  })
  check('duplicate direct conversation prevented', conversationId === conversationIdAgain)

  const { count: aliceConversationCount } = await alice.client
    .from('conversations')
    .select('id', { count: 'exact', head: true })
  check('exactly one conversation visible to alice', aliceConversationCount === 1, `got ${aliceConversationCount}`)

  const { data: carolSeesConversation } = await carol.client
    .from('conversations')
    .select('id')
    .eq('id', conversationId)
  check('outsider cannot read the conversation', (carolSeesConversation ?? []).length === 0)

  await expectAnyError(
    'outsider cannot insert a conversation directly',
    carol.client.from('conversations').insert({ type: 'direct', direct_key: `x:${suffix}` }),
  )
  await expectAnyError(
    'outsider cannot add themselves as a participant',
    carol.client
      .from('conversation_participants')
      .insert({ conversation_id: conversationId, user_id: carol.user.id }),
  )

  section('Messages')
  const { data: sent, error: sendError } = await alice.client
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_id: alice.user.id,
      content: 'hello bob',
      message_type: 'text',
    })
    .select('*')
    .single()
  check('alice can send a message', !sendError && Boolean(sent?.id), sendError?.message)

  await expectAnyError(
    'alice cannot send as bob',
    alice.client.from('messages').insert({
      conversation_id: conversationId,
      sender_id: bob.user.id,
      content: 'forged sender',
    }),
  )

  await expectAnyError(
    'outsider cannot send into the conversation',
    carol.client.from('messages').insert({
      conversation_id: conversationId,
      sender_id: carol.user.id,
      content: 'intruder',
    }),
  )

  const { data: bobInbox } = await bob.client
    .from('messages')
    .select('id, content')
    .eq('conversation_id', conversationId)
  check('bob can read the conversation', (bobInbox ?? []).some((message) => message.content === 'hello bob'))

  const { data: carolInbox } = await carol.client
    .from('messages')
    .select('id')
    .eq('conversation_id', conversationId)
  check('outsider cannot read messages', (carolInbox ?? []).length === 0)

  const { data: edited, error: editError } = await alice.client
    .from('messages')
    .update({ content: 'hello bob!', edited_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', sent.id)
    .select('content, edited_at')
    .single()
  check('sender can edit own message', !editError && edited?.content === 'hello bob!' && Boolean(edited?.edited_at), editError?.message)

  const { data: bobEdit, error: bobEditError } = await bob.client
    .from('messages')
    .update({ content: 'edited by bob' })
    .eq('id', sent.id)
    .select('id')
  check('other participant cannot edit the message', !bobEditError && (bobEdit ?? []).length === 0, bobEditError?.message)

  // Realtime delivery: bob listens, alice sends.
  //
  // Realtime offers at-most-once delivery, and a change that races the channel
  // join can be dropped. The suite therefore retries the send a couple of times;
  // any delivered event proves the end-to-end path. (The app refetches on load,
  // so a missed event never leaves a client permanently stale.)
  const buffer = []
  const waiters = []

  const channel = bob.client
    .channel(`verify:${conversationId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        const message = payload.new
        const index = waiters.findIndex((waiter) => waiter.content === message.content)
        if (index === -1) {
          buffer.push(message)
          return
        }
        const [waiter] = waiters.splice(index, 1)
        clearTimeout(waiter.timer)
        waiter.resolve(message)
      },
    )

  const joined = new Promise((resolve, reject) => {
    channel.subscribe((status, error) => {
      if (status === 'SUBSCRIBED') resolve()
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        reject(new Error(`channel ${status}${error ? `: ${error.message ?? error}` : ''}`))
      }
    })
  })

  function waitForContent(content, timeoutMs) {
    const buffered = buffer.findIndex((message) => message.content === content)
    if (buffered !== -1) return Promise.resolve(buffer.splice(buffered, 1)[0])

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = waiters.findIndex((waiter) => waiter.content === content)
        if (index !== -1) waiters.splice(index, 1)
        reject(new Error(`no realtime event for "${content}" within ${timeoutMs}ms`))
      }, timeoutMs)
      waiters.push({ content, resolve, timer })
    })
  }

  let realtimePayload = null
  let realtimeSendError = null

  try {
    await Promise.race([
      joined,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('channel did not subscribe within 15s')), 15000),
      ),
    ])

    for (let attempt = 1; attempt <= 3 && !realtimePayload; attempt += 1) {
      const content = `realtime check ${attempt}`
      const { error } = await alice.client.from('messages').insert({
        conversation_id: conversationId,
        sender_id: alice.user.id,
        content,
      })
      realtimeSendError ??= error

      try {
        realtimePayload = await waitForContent(content, 8000)
      } catch {
        // Missed event: retry once or twice.
      }
    }

    check('realtime send had no error', !realtimeSendError, realtimeSendError?.message)
    check(
      'realtime delivers new messages',
      Boolean(realtimePayload),
      realtimePayload ? undefined : 'no event after 3 attempts',
    )
  } catch (error) {
    check('realtime delivers new messages', false, error.message)
  } finally {
    void bob.client.removeChannel(channel)
  }

  section('Read receipts and conversation list')
  const { data: receiptStamp, error: receiptError } = await bob.client.rpc(
    'mark_conversation_read',
    { p_conversation_id: conversationId },
  )
  check(
    'bob can mark the conversation read (server clock)',
    !receiptError && Boolean(receiptStamp),
    receiptError?.message,
  )

  const { data: carolReceipt } = await carol.client.rpc('mark_conversation_read', {
    p_conversation_id: conversationId,
  })
  check('outsider cannot mark the conversation read', carolReceipt === null)

  const { data: summaries } = await bob.client
    .from('conversation_summaries')
    .select('conversation_id, unread_count, last_message_content')
  const bobSummary = (summaries ?? []).find((row) => row.conversation_id === conversationId)
  check(
    'conversation summary has latest message',
    Boolean(realtimePayload) && bobSummary?.last_message_content === realtimePayload.content,
    bobSummary?.last_message_content,
  )
  check('unread count is zero after reading', bobSummary?.unread_count === 0, String(bobSummary?.unread_count))

  section('Message deletion')
  const { data: deleted, error: deleteError } = await alice.client
    .from('messages')
    .update({ content: null, deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', sent.id)
    .select('content, deleted_at')
    .single()
  check('sender can soft-delete own message', !deleteError && deleted?.content === null && Boolean(deleted?.deleted_at), deleteError?.message)

  const { data: bobDelete } = await bob.client
    .from('messages')
    .update({ content: null, deleted_at: new Date().toISOString() })
    .eq('id', sent.id)
    .select('id')
  check('non-sender cannot soft-delete the message', (bobDelete ?? []).length === 0)

  section('Avatar storage')
  const alicePath = `${alice.user.id}/avatar-${Date.now()}.png`
  const bobPath = `${bob.user.id}/avatar-${Date.now()}.png`

  const { error: aliceUploadError } = await alice.client.storage
    .from('avatars')
    .upload(alicePath, PNG_BYTES, { contentType: 'image/png' })
  check('user can upload their own avatar', !aliceUploadError, aliceUploadError?.message)

  const { data: publicUrlData } = alice.client.storage.from('avatars').getPublicUrl(alicePath)
  const publicResponse = await fetch(publicUrlData.publicUrl)
  check('avatar is publicly readable', publicResponse.ok, String(publicResponse.status))

  await expectAnyError(
    "user cannot upload into another user's folder",
    alice.client.storage
      .from('avatars')
      .upload(bobPath, PNG_BYTES, { contentType: 'image/png' }),
  )

  await expectAnyError(
    'non-image MIME type is rejected by the bucket',
    alice.client.storage
      .from('avatars')
      .upload(`${alice.user.id}/avatar-bad-${Date.now()}.txt`, Buffer.from('not an image'), {
        contentType: 'text/plain',
      }),
  )

  await expectAnyError(
    'oversized upload is rejected by the bucket',
    alice.client.storage
      .from('avatars')
      .upload(`${alice.user.id}/avatar-big-${Date.now()}.png`, Buffer.alloc(3 * 1024 * 1024), {
        contentType: 'image/png',
      }),
  )

  // Set up a bob avatar via the admin client so alice's delete attempt is real.
  const { error: bobAdminUploadError } = await admin.storage
    .from('avatars')
    .upload(bobPath, PNG_BYTES, { contentType: 'image/png', upsert: true })
  check('admin fixture upload for bob avatar', !bobAdminUploadError, bobAdminUploadError?.message)

  const { data: bobListingAfter } = await admin.storage.from('avatars').list(bob.user.id)
  const bobFileExists = (bobListingAfter ?? []).some((file) => bobPath.endsWith(file.name))

  await alice.client.storage.from('avatars').remove([bobPath])
  const { data: bobListingAfterAttack } = await admin.storage.from('avatars').list(bob.user.id)
  const bobFileStillExists = (bobListingAfterAttack ?? []).some((file) => bobPath.endsWith(file.name))
  check("user cannot delete another user's avatar", bobFileExists && bobFileStillExists)

  const { error: aliceRemoveError } = await alice.client.storage.from('avatars').remove([alicePath])
  check('user can delete their own avatar', !aliceRemoveError, aliceRemoveError?.message)

  section('Anonymous access')
  const anon = createClient(url, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: anonProfiles, error: anonProfilesError } = await anon.from('profiles').select('id').limit(1)
  check('anonymous cannot read profiles', Boolean(anonProfilesError) || (anonProfiles ?? []).length === 0)
  const { data: anonMessages, error: anonMessagesError } = await anon.from('messages').select('id').limit(1)
  check('anonymous cannot read messages', Boolean(anonMessagesError) || (anonMessages ?? []).length === 0)
} catch (error) {
  failures += 1
  results.push(`\nUNEXPECTED ERROR: ${error.stack ?? error.message}`)
} finally {
  section('Cleanup')

  // Conversations are shared containers, so deleting a test user (which cascades
  // their profile/participants/messages) would leave empty conversations behind.
  // Remove the test users' conversations and their avatar objects explicitly.
  const { data: memberships, error: membershipError } =
    createdUserIds.length === 0
      ? { data: [], error: null }
      : await admin
          .from('conversation_participants')
          .select('conversation_id')
          .in('user_id', createdUserIds)
  if (membershipError) {
    results.push(`  WARN  could not list test memberships: ${membershipError.message}`)
  }

  const conversationIds = [
    ...new Set((memberships ?? []).map((row) => row.conversation_id)),
  ]

  if (conversationIds.length > 0) {
    const { error: conversationError } = await admin
      .from('conversations')
      .delete()
      .in('id', conversationIds)
    if (conversationError) {
      results.push(`  WARN  could not delete test conversations: ${conversationError.message}`)
    }
  }

  async function cleanupAvatars(id) {
    try {
      const { data: files } = await admin.storage.from('avatars').list(id)
      if (files && files.length > 0) {
        await admin.storage
          .from('avatars')
          .remove(files.map((file) => `${id}/${file.name}`))
      }
    } catch {
      // Storage cleanup must not stop user deletion.
    }
  }

  for (const id of createdUserIds) {
    await cleanupAvatars(id)

    const { error } = await admin.auth.admin.deleteUser(id)
    if (error) results.push(`  WARN  could not delete test user ${id}: ${error.message}`)
  }

  let remainingUsers = 0
  for (const id of createdUserIds) {
    const { data } = await admin.auth.admin.getUserById(id)
    if (data?.user) remainingUsers += 1
  }
  check('test users removed', createdUserIds.length > 0 && remainingUsers === 0, `${remainingUsers} remaining`)

  let remainingConversations = 0
  if (conversationIds.length > 0) {
    const { data: leftoverConversations, error: leftoverError } = await admin
      .from('conversations')
      .select('id')
      .in('id', conversationIds)
    if (leftoverError) {
      results.push(`  WARN  could not verify conversation cleanup: ${leftoverError.message}`)
    }
    remainingConversations = (leftoverConversations ?? []).length
  }
  check(
    'test conversations removed',
    remainingConversations === 0,
    `${remainingConversations} remaining`,
  )

  let leftoverObjects = 0
  for (const id of createdUserIds) {
    const { data: files } = await admin.storage.from('avatars').list(id)
    leftoverObjects += (files ?? []).length
  }
  check('test avatar objects removed', leftoverObjects === 0, `${leftoverObjects} remaining`)

  console.log(results.join('\n'))
  console.log(
    failures === 0
      ? `\nALL BACKEND CHECKS PASSED (${results.filter((line) => line.includes('PASS')).length} checks)`
      : `\n${failures} BACKEND CHECK(S) FAILED`,
  )
  process.exit(failures === 0 ? 0 : 1)
}
