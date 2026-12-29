import * as v from 'valibot'
import { validateInput } from '../../errors/index.js'
import { toEncodedMsgs } from '../../encoding/sdkMsg.js'
import type { MsgInput, EncodedMsg } from '../../types/index.js'

/**
 * One message, or several that succeed or fail together: encoded ones, those of
 * `@injectivelabs/sdk-ts`, or both.
 */
export type TxMsgs = MsgInput | readonly MsgInput[]

export const createNonEmptyBytesSchema = (message: string) =>
  v.pipe(
    v.instance(Uint8Array),
    v.check(({ length }) => length > 0, message),
  )

export const createTxHashSchema = () =>
  v.pipe(
    v.string(),
    v.regex(/^[0-9a-f]{64}$/i, 'Expected a transaction hash of 64 hex digits'),
    v.toUpperCase(),
  )

const createMsgsSchema = () =>
  v.object({
    msgs: v.pipe(
      v.array(
        v.object({
          typeUrl: v.pipe(
            v.string(),
            v.startsWith('/', 'Expected a type URL with a leading slash'),
          ),
          value: v.instance(Uint8Array),
          toAmino: v.optional(v.function()),
          toEip712: v.optional(v.function()),
          toProtoJson: v.optional(v.function()),
          toEip712Types: v.optional(v.function()),
          eip712V1UnsupportedReason: v.optional(v.string()),
          eip712V1FieldTypes: v.optional(v.record(v.string(), v.string())),
        }),
      ),
      v.nonEmpty('A transaction needs at least one message'),
    ),
  })

/**
 * Encodes the messages of `sdk-ts` among them. Validates a copy and returns the
 * messages themselves, so that they keep every optional encoding.
 */
export const validateMsgBatch = (msgs: TxMsgs): readonly EncodedMsg[] => {
  const batch = toEncodedMsgs(msgs)

  validateInput(createMsgsSchema(), { msgs: batch })

  return batch
}
