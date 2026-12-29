import { ScalarType } from '@protobuf-ts/runtime'
import { isRecord } from './isRecord.js'
import { invalid } from '../errors/index.js'
import type {
  FieldInfo,
  IMessageType,
  JsonWriteOptions,
} from '@protobuf-ts/runtime'
import type { ValidationError } from '../errors/index.js'

type JsonFields = Record<string, unknown>

const WASM_MESSAGE = /^cosmwasm\.wasm\.v1\.Msg/

const noDefaultJson = (
  { typeName }: IMessageType<any>,
  reason: string,
  cause?: unknown,
): ValidationError =>
  invalid(
    '',
    `/${typeName} has no default JSON encoding${reason}. Pass ` +
      '`toProtoJson` and `toAmino`',
    cause,
  )

const isBytes = (field: FieldInfo): boolean =>
  field.kind === 'scalar' && field.T === ScalarType.BYTES

/** The chain writes the JSON that a contract takes as such, not in base64. */
const hasContractJson = ({ typeName, fields }: IMessageType<any>): boolean =>
  WASM_MESSAGE.test(typeName) &&
  fields.some((field) => field.name === 'msg' && isBytes(field))

export const toJsonFields = <Message extends object>(
  type: IMessageType<Message>,
  message: Message,
  options: Partial<JsonWriteOptions>,
): JsonFields => {
  if (hasContractJson(type)) {
    throw noDefaultJson(type, ', as its `msg` is the JSON of a contract')
  }

  try {
    return type.toJson(message, {
      useProtoFieldName: true,
      ...options,
    }) as JsonFields
  } catch (cause) {
    throw noDefaultJson(type, '', cause)
  }
}

/** Unlike `protobuf-ts`, the chain writes empty bytes as `null`. */
const withNullBytes = (type: IMessageType<any>, json: unknown): unknown => {
  if (Array.isArray(json)) {
    return json.map((entry) => withNullBytes(type, entry))
  }

  if (!isRecord(json)) {
    return json
  }

  const fields = { ...json }

  for (const field of type.fields) {
    const { name, oneof } = field

    if (isBytes(field) && fields[name] === '' && !oneof) {
      fields[name] = null
    } else if (name in fields && field.kind === 'message') {
      fields[name] = withNullBytes(field.T(), fields[name])
    }
  }

  return fields
}

/** What the chain writes for messages without decimals or an `Any`. */
export const toProtoJsonFields = <Message extends object>(
  type: IMessageType<Message>,
  message: Message,
): JsonFields =>
  withNullBytes(
    type,
    toJsonFields(type, message, { emitDefaultValues: true }),
  ) as JsonFields
