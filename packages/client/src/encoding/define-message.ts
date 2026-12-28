import {
  LongType,
  RepeatType,
  ScalarType,
  MessageType,
} from '@protobuf-ts/runtime'
import type { EnumInfo, PartialFieldInfo } from '@protobuf-ts/runtime'

type MessageKind = () => MessageType<any>

type UnpackedKind = 'string' | MessageKind

export type FieldKind =
  | 'bool'
  | 'int32'
  | 'int64'
  | 'string'
  | 'sint32'
  | 'sint64'
  | 'uint64'
  | { readonly enumInfo: EnumInfo }
  | MessageKind

export type FieldEntry =
  | readonly [no: number, name: string, kind: FieldKind, repeat?: undefined]
  | readonly [no: number, name: string, kind: UnpackedKind, repeat: 'repeated']

const toFieldInfo = ([
  no,
  name,
  kind,
  repeat,
]: FieldEntry): PartialFieldInfo => {
  const repetition = repeat
    ? ({ repeat: RepeatType.UNPACKED } as const)
    : ({ repeat: RepeatType.NO } as const)
  const field = { no, name, ...repetition }

  if (typeof kind === 'function') {
    return { ...field, kind: 'message', T: kind }
  }

  if (typeof kind === 'object') {
    return { ...field, kind: 'enum', T: () => kind.enumInfo }
  }

  const scalar = { ...field, kind: 'scalar' } as const

  switch (kind) {
    case 'bool':
      return { ...scalar, T: ScalarType.BOOL }
    case 'int32':
      return { ...scalar, T: ScalarType.INT32 }
    case 'int64':
      return { ...scalar, T: ScalarType.INT64, L: LongType.BIGINT }
    case 'string':
      return { ...scalar, T: ScalarType.STRING }
    case 'sint32':
      return { ...scalar, T: ScalarType.SINT32 }
    case 'sint64':
      return { ...scalar, T: ScalarType.SINT64, L: LongType.BIGINT }
    case 'uint64':
      return { ...scalar, T: ScalarType.UINT64, L: LongType.BIGINT }
  }
}

export const defineMessage = <Message extends object>(
  typeName: string,
  entries: readonly FieldEntry[],
): MessageType<Message> =>
  new MessageType<Message>(typeName, entries.map(toFieldInfo))
