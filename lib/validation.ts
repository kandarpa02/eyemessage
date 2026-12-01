export const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/
export const DISPLAY_NAME_MAX_LENGTH = 50
export const BIO_MAX_LENGTH = 280
export const MESSAGE_MAX_LENGTH = 4000

export function validateDisplayName(value: string): string | null {
  const trimmed = value.trim()

  if (trimmed.length === 0) return 'Display name is required.'
  if (trimmed.length > DISPLAY_NAME_MAX_LENGTH) {
    return `Display name must be ${DISPLAY_NAME_MAX_LENGTH} characters or fewer.`
  }

  return null
}

export function validateUsername(value: string): string | null {
  if (!USERNAME_PATTERN.test(value)) {
    return 'Username must be 3–30 characters: lowercase letters, numbers and underscores.'
  }

  return null
}

export function validateBio(value: string): string | null {
  if (value.length > BIO_MAX_LENGTH) {
    return `Bio must be ${BIO_MAX_LENGTH} characters or fewer.`
  }

  return null
}

/**
 * PostgREST `or=` filters treat commas and parentheses as syntax, so strip them
 * from user input before building a pattern. This is not SQL injection — PostgREST
 * parameterises values — but it prevents malformed filters.
 */
export function sanitizeSearchTerm(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_ ]/g, '')
    .trim()
    .slice(0, 30)
}

/** Database errors are developer-facing; surface them as plain text. */
export function describeError(error: { message: string } | null): string | null {
  if (!error) return null
  if (/duplicate key/i.test(error.message)) return 'That value is already taken.'
  if (/profiles_username_format/i.test(error.message)) {
    return 'Username must be 3–30 characters: lowercase letters, numbers and underscores.'
  }
  if (/permission denied|row-level security/i.test(error.message)) {
    return 'You do not have permission to do that.'
  }
  return error.message
}
