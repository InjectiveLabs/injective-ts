const GO_ESCAPED = /[<>&\u2028\u2029]/g

/**
 * Escapes JSON the way Go's `encoding/json` does. The chain rebuilds the signed
 * JSON with Go, so a signature over anything else does not verify.
 */
export const escapeGoJson = (json: string): string =>
  json.replace(
    GO_ESCAPED,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )

export const stringifyGoJson = (value: unknown): string =>
  escapeGoJson(
    JSON.stringify(value, (_key, entry: unknown) =>
      typeof entry === 'bigint' ? entry.toString() : entry,
    ),
  )
