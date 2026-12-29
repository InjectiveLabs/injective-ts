import { isRecord } from './isRecord.js'
import { invalid } from '../errors/index.js'
import type {
  AminoMsg,
  MsgInput,
  EncodedMsg,
  SdkMsgLike,
  Eip712Types,
} from '../types/index.js'

const V1_UNSUPPORTED = 'the chain cannot type some of its fields'

type Method = Exclude<keyof SdkMsgLike, 'constructor'>

const call = (msg: SdkMsgLike, method: Method, path: string): unknown => {
  try {
    return msg[method]?.()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)

    throw invalid(path, `${method}() of the message failed: ${reason}`, error)
  }
}

const callForAmino = (
  msg: SdkMsgLike,
  method: 'toAmino' | 'toEip712',
  path: string,
): AminoMsg => {
  const result = call(msg, method, path)

  if (
    !isRecord(result) ||
    typeof result.type !== 'string' ||
    result.type === '' ||
    !isRecord(result.value)
  ) {
    throw invalid(path, `Expected ${method}() to return a type and a value`)
  }

  return { type: result.type, value: result.value }
}

const callForTypes = (msg: SdkMsgLike, path: string): Eip712Types => {
  const types = call(msg, 'toEip712Types', path)

  if (!(types instanceof Map)) {
    throw invalid(path, 'Expected toEip712Types() to return a Map')
  }

  return Object.fromEntries(types)
}

const callForJson = (
  msg: SdkMsgLike,
  method: Method,
  path: string,
): Record<string, unknown> => {
  const json = call(msg, method, path)

  if (!isRecord(json)) {
    throw invalid(path, `Expected ${method}() to return fields`)
  }

  return json
}

const hasOnlyV2 = (msg: SdkMsgLike): boolean =>
  (msg.constructor as { eip712V1Supported?: boolean } | undefined)
    ?.eip712V1Supported === false

const findProtoJsonMethod = (msg: SdkMsgLike) =>
  (['toEip712V2', 'toWeb3Gw', 'toWeb3'] as const).find(
    (method) => typeof msg[method] === 'function',
  )

/** Tells the messages of `@injectivelabs/sdk-ts` from encoded ones. */
export const isSdkMsg = (value: unknown): value is SdkMsgLike =>
  isRecord(value) &&
  typeof value.toBinary === 'function' &&
  typeof value.toDirectSign === 'function'

/** Like `fromSdkMsg`, for a message at a `path` of the input. */
const adaptSdkMsg = (msg: SdkMsgLike, path: string): EncodedMsg => {
  if (!isSdkMsg(msg)) {
    throw invalid(path, 'Expected a message of `@injectivelabs/sdk-ts`')
  }

  const at = (field: string) => (path ? `${path}.${field}` : field)
  const direct = call(msg, 'toDirectSign', path)
  const typeUrl = isRecord(direct) ? direct.type : undefined

  if (typeof typeUrl !== 'string' || !typeUrl.startsWith('/')) {
    throw invalid(at('typeUrl'), 'Expected a type URL with a leading slash')
  }

  const value = call(msg, 'toBinary', path)

  if (!(value instanceof Uint8Array)) {
    throw invalid(at('value'), 'Expected toBinary() to return a Uint8Array')
  }

  const protoJsonMethod = findProtoJsonMethod(msg)

  // Called on demand: a message may not support the ways to sign it that are
  // not used.
  return {
    typeUrl,
    value,
    ...(typeof msg.toAmino === 'function' && {
      toAmino: () => callForAmino(msg, 'toAmino', path),
    }),
    ...(typeof msg.toEip712 === 'function' && {
      toEip712: () => callForAmino(msg, 'toEip712', path),
    }),
    ...(typeof msg.toEip712Types === 'function' && {
      toEip712Types: () => callForTypes(msg, path),
    }),
    ...(protoJsonMethod && {
      toProtoJson: () => ({
        '@type': typeUrl,
        ...callForJson(msg, protoJsonMethod, path),
      }),
    }),
    ...(hasOnlyV2(msg) && { eip712V1UnsupportedReason: V1_UNSUPPORTED }),
  }
}

/**
 * Encodes a message of `@injectivelabs/sdk-ts`. What takes messages, such as
 * `client.tx.send`, does so by itself.
 *
 * @example
 * ```ts
 * const msg = fromSdkMsg(MsgSend.fromJSON({ ... }))
 * ```
 *
 * @throws `ValidationError` when it can't be encoded. What it can't be signed
 * with only throws once it is.
 */
export const fromSdkMsg = (msg: SdkMsgLike): EncodedMsg => adaptSdkMsg(msg, '')

const isBatch = (
  msgs: MsgInput | readonly MsgInput[],
): msgs is readonly MsgInput[] => Array.isArray(msgs)

/** Leaves encoded messages as they are, and does not validate them. */
export const toEncodedMsgs = (
  msgs: MsgInput | readonly MsgInput[],
): readonly EncodedMsg[] => {
  const batch: readonly MsgInput[] = isBatch(msgs) ? msgs : [msgs]

  return batch.map((msg, index) =>
    isSdkMsg(msg) ? adaptSdkMsg(msg, `msgs.${index}`) : msg,
  )
}
