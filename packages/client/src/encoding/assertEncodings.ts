import { toAminoMsg } from './amino.js'
import { invalid } from '../errors/index.js'
import {
  toV1MsgTypes,
  toEip712V1Msg,
  toProtoJsonMsg,
  assertEip712V1Support,
} from './eip712.js'
import type { EncodedMsg } from '../types/index.js'

const assertEncodes = (
  msgs: readonly EncodedMsg[],
  encode: (msg: EncodedMsg) => unknown,
): void =>
  msgs.forEach((msg, index) => {
    try {
      encode(msg)
    } catch (error) {
      throw invalid(
        `msgs.${index}`,
        error instanceof Error ? error.message : String(error),
        error,
      )
    }
  })

export const assertAminoEncoding = (msgs: readonly EncodedMsg[]): void =>
  assertEncodes(msgs, (msg) => toAminoMsg(msg))

export const assertProtoJsonEncoding = (msgs: readonly EncodedMsg[]): void =>
  assertEncodes(msgs, (msg) => toProtoJsonMsg(msg))

/** V1 signs `toEip712`, so only a message without it needs `toAmino`. */
export const assertEip712V1Encoding = (msgs: readonly EncodedMsg[]): void => {
  assertEip712V1Support(msgs)
  assertEncodes(msgs, (msg) => toEip712V1Msg(msg))
  toV1MsgTypes(msgs)
}
