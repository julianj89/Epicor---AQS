/** How interactive login behaves. `both` tries local bcrypt first when a user has a password hash, else Epicor. */
export type AuthMode = 'local' | 'epicor' | 'both'

export function getAuthMode(): AuthMode {
  const raw = (process.env.AUTH_MODE ?? 'local').toLowerCase().trim()
  if (raw === 'epicor' || raw === 'both') return raw
  return 'local'
}

export function registrationAllowed(): boolean {
  const mode = getAuthMode()
  return mode === 'local' || mode === 'both'
}
