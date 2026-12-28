import * as v from 'valibot'
import { parseUserInput } from '../../errors/index.js'
import type { EncodedMsg } from '../../types/index.js'

/** One message, or several that succeed or fail together. */
export type TxMsgs = EncodedMsg | readonly EncodedMsg[]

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
          toProtoJson: v.optional(v.function()),
        }),
      ),
      v.nonEmpty('A transaction needs at least one message'),
    ),
  })

const isBatch = (msgs: TxMsgs): msgs is readonly EncodedMsg[] =>
  Array.isArray(msgs)

export const validateMsgBatch = (msgs: TxMsgs): readonly EncodedMsg[] => {
  const batch = isBatch(msgs) ? msgs : [msgs]

  parseUserInput(createMsgsSchema(), { msgs: batch })

  return batch
}
