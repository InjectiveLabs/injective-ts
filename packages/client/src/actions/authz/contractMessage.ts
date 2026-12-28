import * as v from 'valibot'
import { utf8ToBytes } from '@noble/hashes/utils'
import { escapeGoJson, stringifyGoJson } from '../../encoding/json.js'

const JSON_STRING_OR_SPACE = /("[^"\\]*(?:\\.[^"\\]*)*")|[\t\n\r ]+/g

const toBytes = (message: unknown): Uint8Array => {
  if (message instanceof Uint8Array) {
    return message
  }

  const json =
    typeof message === 'string'
      ? message
      : JSON.stringify(message, (_key, entry: unknown) =>
          typeof entry === 'bigint' ? entry.toString() : entry,
        )

  return utf8ToBytes(json)
}

const toJsonText = (message: unknown): string => {
  const text = new TextDecoder('utf-8', {
    fatal: true,
    ignoreBOM: true,
  }).decode(toBytes(message))

  JSON.parse(text)

  return text
}

const isMessage = (value: unknown): boolean =>
  typeof value === 'string' ||
  value instanceof Uint8Array ||
  Object.prototype.toString.call(value) === '[object Object]'

export const createContractMessageSchema = () =>
  v.pipe(
    v.custom<string | Uint8Array | Record<string, unknown>>(
      isMessage,
      'Expected JSON or an object',
    ),
    v.rawTransform<string | Uint8Array | Record<string, unknown>, string>(
      ({ dataset, addIssue, NEVER }) => {
        try {
          return toJsonText(dataset.value)
        } catch {
          addIssue({ message: 'Expected valid JSON' })

          return NEVER
        }
      },
    ),
  )

/**
 * The chain signs the JSON as it was written, only without the whitespace.
 * Parsing it loses e.g. large numbers and the order of numeric keys.
 */
export const survivesJsonParsing = (json: string): boolean =>
  stringifyGoJson(JSON.parse(json)) ===
  escapeGoJson(json.replace(JSON_STRING_OR_SPACE, '$1'))
