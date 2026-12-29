import { toAminoMsg } from '../encoding/amino.js'
import { toProtoJsonMsg } from '../encoding/eip712.js'
import {
  formatAminoDuration,
  formatProtoDuration,
  formatAminoTimestamp,
  formatProtoTimestamp,
} from '../encoding/time.js'
import type { EncodedMsg } from '../types/index.js'
import type { ProtoAny } from '../encoding/index.js'
import type { ProtoDuration, ProtoTimestamp } from '../encoding/time.js'

type JsonFields = Record<string, unknown>

export type JsonFormat = {
  nest(part: EncodedMsg): JsonFields
  duration(duration: ProtoDuration): string
  timestampField(name: string, timestamp?: ProtoTimestamp): JsonFields
}

export type EncodeMsgParams = {
  readonly typeUrl: string
  readonly aminoType?: string
  readonly value: Uint8Array
  readonly parts?: readonly EncodedMsg[]
  /** In the order of the proto fields, which is the one that gets signed. */
  readonly toFields: (format: JsonFormat) => JsonFields
  readonly eip712V1UnsupportedReason?: string
}

const protoFormat: JsonFormat = {
  nest: (part) => toProtoJsonMsg(part),
  duration: formatProtoDuration,
  timestampField: (name, timestamp) => ({
    [name]: timestamp ? formatProtoTimestamp(timestamp) : null,
  }),
}

const aminoFormat: JsonFormat = {
  nest: (part) => toAminoMsg(part),
  duration: formatAminoDuration,
  timestampField: (name, timestamp) =>
    timestamp ? { [name]: formatAminoTimestamp(timestamp) } : {},
}

const findUnsupportedReason = (
  parts: readonly EncodedMsg[],
): string | undefined => {
  const part = parts.find(
    ({ eip712V1UnsupportedReason: reason }) => reason !== undefined,
  )

  return part && `${part.typeUrl}: ${part.eip712V1UnsupportedReason}`
}

export const toProtoAny = ({ typeUrl, value }: EncodedMsg): ProtoAny => ({
  typeUrl,
  value,
})

export const encodeMsg = ({
  value,
  typeUrl,
  toFields,
  aminoType,
  parts = [],
  eip712V1UnsupportedReason = findUnsupportedReason(parts),
}: EncodeMsgParams): EncodedMsg => ({
  typeUrl,
  value,
  toProtoJson: () => ({ '@type': typeUrl, ...toFields(protoFormat) }),
  ...(aminoType !== undefined && {
    toAmino: () => ({ type: aminoType, value: toFields(aminoFormat) }),
  }),
  ...(eip712V1UnsupportedReason !== undefined && { eip712V1UnsupportedReason }),
})
