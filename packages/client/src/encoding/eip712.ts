import { keccak_256 } from '@noble/hashes/sha3'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils'
import { hexToBytes } from './hex.js'
import { toAminoMsg } from './amino.js'
import { isRecord } from './isRecord.js'
import { stringifyGoJson } from './json.js'
import { invalid } from '../errors/index.js'
import { recoverPubKey } from './signature.js'
import type { ValidationError } from '../errors/index.js'
import type {
  Hex,
  TxFee,
  AminoMsg,
  TypedData,
  EncodedMsg,
  Eip712Types,
  InjectiveTypedData,
  Eip712TypedDataField,
} from '../types/index.js'

export type Eip712TxParams = {
  /** Cosmos chain id, e.g. `injective-1`. */
  readonly chainId: string
  /** Chain id of the EIP-712 domain: the one the wallet is connected to. */
  readonly typedDataChainId: number
  readonly accountNumber: bigint
  readonly sequence: bigint
  readonly timeoutHeight?: bigint
  readonly memo?: string
  readonly fee: TxFee
  readonly msgs: readonly EncodedMsg[]
}

export type Eip712V1TxParams = Eip712TxParams & {
  /**
   * Types of the message value, starting at `MsgValue`. Inferred when omitted,
   * which is not possible for messages with empty arrays, or with untyped
   * numeric fields.
   */
  readonly msgTypes?: Eip712Types
}

const DOMAIN = {
  name: 'Injective Web3',
  version: '1.0.0',
  salt: '0',
} as const

const domainTypes = (
  verifyingContractType: 'address' | 'string',
): readonly Eip712TypedDataField[] => [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: verifyingContractType },
  { name: 'salt', type: 'string' },
]

const toCoins = ({ amount: coins }: TxFee) =>
  coins.map(({ denom, amount }) => ({ denom, amount }))

/**
 * The key order is the chain's, not alphabetical. Integers are written by hand
 * because `JSON.stringify` only supports them up to 2^53. The chain rebuilds the
 * fee without its granter, so a signature over one would not verify.
 */
const stringifyContext = ({
  fee,
  chainId,
  sequence,
  accountNumber,
  memo = '',
  timeoutHeight = 0n,
}: Eip712TxParams): string => {
  const feeFields = [
    `"amount":${stringifyGoJson(toCoins(fee))}`,
    `"gas":${fee.gas}`,
    ...(fee.payer ? [`"payer":${stringifyGoJson(fee.payer)}`] : []),
  ]
  const fields = [
    `"account_number":${accountNumber}`,
    `"chain_id":${stringifyGoJson(chainId)}`,
    `"fee":{${feeFields.join(',')}}`,
    `"memo":${stringifyGoJson(memo)}`,
    `"sequence":${sequence}`,
    `"timeout_height":${timeoutHeight}`,
  ]

  return `{${fields.join(',')}}`
}

export const toProtoJsonMsg = (
  msg: EncodedMsg,
  path = '',
): Record<string, unknown> => {
  if (!msg.toProtoJson) {
    throw invalid(path, `${msg.typeUrl} has no proto JSON encoding`)
  }

  // The chain writes `@type` first, wherever `toProtoJson` puts it.
  return { '@type': msg.typeUrl, ...msg.toProtoJson() }
}

export const toProtoJsonMsgs = (
  msgs: readonly EncodedMsg[],
): Record<string, unknown>[] =>
  msgs.map((msg, index) => toProtoJsonMsg(msg, `msgs.${index}`))

export const stringifyV2Msgs = (msgs: readonly EncodedMsg[]): string =>
  stringifyGoJson(toProtoJsonMsgs(msgs))

/** Builds the payload of `SIGN_MODE_EIP712_V2`. Supports every message. */
export const buildEip712V2TypedData = (
  params: Eip712TxParams,
): InjectiveTypedData => ({
  types: {
    EIP712Domain: domainTypes('address'),
    Tx: [
      { name: 'context', type: 'string' },
      { name: 'msgs', type: 'string' },
    ],
  },
  primaryType: 'Tx',
  domain: {
    ...DOMAIN,
    chainId: params.typedDataChainId,
    verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
  },
  message: {
    context: stringifyContext(params),
    msgs: stringifyV2Msgs(params.msgs),
  },
})

const toPascalCase = (name: string): string =>
  name
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')

const cannotInfer = (name: string): ValidationError =>
  invalid(
    'msgTypes',
    `The EIP-712 V1 type of "${name}" can't be inferred. Pass msgTypes or use V2`,
  )

/** The order of the types does not matter, unlike that of their fields. */
const isSameShape = (a: Eip712Types, b: Eip712Types): boolean => {
  const names = Object.keys(a)

  return (
    names.length === Object.keys(b).length &&
    names.every((name) => JSON.stringify(a[name]) === JSON.stringify(b[name]))
  )
}

const inferV1Types = (
  value: Record<string, unknown>,
  typeName: string,
  fieldTypes?: Readonly<Record<string, string>>,
): Record<string, readonly Eip712TypedDataField[]> => {
  const nestedTypes: Record<string, readonly Eip712TypedDataField[]> = {}
  const fields: Eip712TypedDataField[] = []

  for (const [name, entry] of Object.entries(value)) {
    // The chain leaves empty strings out of the types.
    if (entry === undefined || entry === null || entry === '') {
      continue
    }

    const samples: unknown[] = Array.isArray(entry) ? entry : [entry]
    const suffix = Array.isArray(entry) ? '[]' : ''
    const [sample] = samples
    const declaredType = fieldTypes?.[name]

    if (declaredType) {
      fields.push({ name, type: `${declaredType}${suffix}` })
    } else if (typeof sample === 'string') {
      fields.push({ name, type: `string${suffix}` })
    } else if (typeof sample === 'boolean') {
      fields.push({ name, type: `bool${suffix}` })
    } else if (isRecord(sample)) {
      const parent = typeName === 'MsgValue' ? 'Type' : typeName
      const type = `${parent}${toPascalCase(name)}`

      const types = inferV1Types(sample, type, fieldTypes)

      if (
        !samples.every(
          (other) =>
            isRecord(other) &&
            isSameShape(inferV1Types(other, type, fieldTypes), types),
        )
      ) {
        throw cannotInfer(name)
      }

      fields.push({ name, type: `${type}${suffix}` })
      Object.assign(nestedTypes, types)
    } else {
      throw cannotInfer(name)
    }
  }

  return { [typeName]: fields, ...nestedTypes }
}

export const toEip712V1Msg = (msg: EncodedMsg, path = ''): AminoMsg =>
  msg.toEip712?.() ?? toAminoMsg(msg, path)

export const toV1MsgTypes = (msgs: readonly EncodedMsg[]): Eip712Types => {
  const [types = { MsgValue: [] }, ...otherTypes] = msgs.map((msg, index) => {
    if (msg.toEip712Types) {
      try {
        return msg.toEip712Types()
      } catch (error) {
        throw invalid(
          `msgs.${index}`,
          error instanceof Error ? error.message : String(error),
          error,
        )
      }
    }

    return inferV1Types(
      toEip712V1Msg(msg, `msgs.${index}`).value,
      'MsgValue',
      msg.eip712V1FieldTypes,
    )
  })

  otherTypes.forEach((other, index) => {
    if (!isSameShape(other, types)) {
      throw invalid(
        `msgs.${index + 1}`,
        'EIP-712 V1 only supports messages of the same shape. Use V2',
      )
    }
  })

  return types
}

const NESTED_VALUE = 'TypeMsgsValue'

/**
 * The V1 types of a `MsgExec`. The chain names the types of a nested message by
 * the path of their field, e.g. `TypeOrder` is `TypeMsgsValueOrder` there.
 */
export const toExecV1Types = (msgs: readonly EncodedMsg[]): Eip712Types => {
  const types = toV1MsgTypes(msgs)
  const rename = (name: string): string =>
    name === 'MsgValue'
      ? NESTED_VALUE
      : `${NESTED_VALUE}${name.replace(/^Type/, '')}`
  const renameField = ({
    name,
    type,
  }: Eip712TypedDataField): Eip712TypedDataField => {
    const element = elementType(type)

    return {
      name,
      type: types[element]
        ? `${rename(element)}${type.slice(element.length)}`
        : type,
    }
  }

  return {
    MsgValue: [
      { name: 'grantee', type: 'string' },
      { name: 'msgs', type: 'TypeMsgs[]' },
    ],
    TypeMsgs: [
      { name: 'type', type: 'string' },
      { name: 'value', type: NESTED_VALUE },
    ],
    ...Object.fromEntries(
      Object.entries(types).map(([name, fields]) => [
        rename(name),
        fields.map(renameField),
      ]),
    ),
  }
}

export const assertEip712V1Support = (msgs: readonly EncodedMsg[]): void => {
  msgs.forEach(({ typeUrl, eip712V1UnsupportedReason: reason }, index) => {
    if (reason !== undefined) {
      throw invalid(
        `msgs.${index}`,
        `EIP-712 V1 does not support ${typeUrl}: ${reason}. Use V2`,
      )
    }
  })
}

/**
 * Builds the payload of EIP-712 V1, which is sent as
 * `SIGN_MODE_LEGACY_AMINO_JSON`. Prefer V2, which supports every message.
 *
 * `fee.payer` is the fee payer of the Web3 extension.
 *
 * @throws `ValidationError` for messages that need V2, whatever `msgTypes` says
 */
export const buildEip712V1TypedData = ({
  fee,
  msgs,
  chainId,
  sequence,
  accountNumber,
  typedDataChainId,
  msgTypes,
  memo = '',
  timeoutHeight = 0n,
}: Eip712V1TxParams): InjectiveTypedData => {
  if (fee.granter) {
    throw invalid('fee.granter', 'EIP-712 does not support a fee granter')
  }

  assertEip712V1Support(msgs)

  const aminoMsgs = msgs.map((msg, index) =>
    toEip712V1Msg(msg, `msgs.${index}`),
  )

  return {
    types: {
      EIP712Domain: domainTypes('string'),
      Tx: [
        { name: 'account_number', type: 'string' },
        { name: 'chain_id', type: 'string' },
        { name: 'fee', type: 'Fee' },
        { name: 'memo', type: 'string' },
        { name: 'msgs', type: 'Msg[]' },
        { name: 'sequence', type: 'string' },
        { name: 'timeout_height', type: 'string' },
      ],
      Fee: [
        ...(fee.payer ? [{ name: 'feePayer', type: 'string' }] : []),
        { name: 'amount', type: 'Coin[]' },
        { name: 'gas', type: 'string' },
      ],
      Coin: [
        { name: 'denom', type: 'string' },
        { name: 'amount', type: 'string' },
      ],
      Msg: [
        { name: 'type', type: 'string' },
        { name: 'value', type: 'MsgValue' },
      ],
      ...(msgTypes ?? toV1MsgTypes(msgs)),
    },
    primaryType: 'Tx',
    domain: {
      ...DOMAIN,
      chainId: typedDataChainId,
      verifyingContract: 'cosmos',
    },
    message: {
      memo,
      chain_id: chainId,
      sequence: sequence.toString(),
      timeout_height: timeoutHeight.toString(),
      account_number: accountNumber.toString(),
      fee: {
        ...(fee.payer && { feePayer: fee.payer }),
        amount: toCoins(fee),
        gas: fee.gas.toString(),
      },
      msgs: aminoMsgs,
    },
  }
}

const DOMAIN_TYPE = 'EIP712Domain'
const ARRAY_TYPE = /^(.+)\[(\d*)\]$/

const elementType = (type: string): string => type.replace(/(\[\d*\])+$/, '')

const collectStructs = (
  type: string,
  types: Eip712Types,
  found: Set<string> = new Set(),
): Set<string> => {
  const name = elementType(type)
  const fields = types[name]

  if (fields && !found.has(name)) {
    found.add(name)
    fields.forEach((field) => collectStructs(field.type, types, found))
  }

  return found
}

const encodeType = (primaryType: string, types: Eip712Types): string => {
  const dependencies = [...collectStructs(primaryType, types)]
    .filter((name) => name !== primaryType)
    .sort()

  return [primaryType, ...dependencies]
    .map((name) => {
      const fields = (types[name] ?? []).map(
        (field) => `${field.type} ${field.name}`,
      )

      return `${name}(${fields.join(',')})`
    })
    .join('')
}

const encodeInteger = (type: string, value: unknown, path: string) => {
  const isSigned = type.startsWith('int')
  const bits = BigInt(type.replace(/^u?int/, '') || 256)
  const integer = toBigInt(value, path)
  const min = isSigned ? -(1n << (bits - 1n)) : 0n
  const max = isSigned ? (1n << (bits - 1n)) - 1n : (1n << bits) - 1n

  if (integer < min || integer > max) {
    throw invalid(path, `${integer} does not fit in ${type}`)
  }

  return hexToBytes(BigInt.asUintN(256, integer).toString(16).padStart(64, '0'))
}

const toBigInt = (value: unknown, path: string): bigint => {
  if (typeof value === 'bigint') {
    return value
  }

  if (
    Number.isSafeInteger(value) ||
    (typeof value === 'string' && /^(-?\d+|0x[0-9a-f]+)$/i.test(value))
  ) {
    return BigInt(value as string | number)
  }

  throw invalid(path, `Expected an integer, received ${String(value)}`)
}

const toBytes = (value: unknown, path: string): Uint8Array => {
  if (value instanceof Uint8Array) {
    return value
  }

  if (typeof value === 'string' && /^0x([0-9a-f]{2})*$/i.test(value)) {
    return hexToBytes(value)
  }

  throw invalid(path, 'Expected bytes or a 0x-prefixed hex string')
}

const encodeFixedBytes = (
  value: unknown,
  path: string,
  { length, align }: { length: number; align: 'left' | 'right' },
): Uint8Array => {
  const bytes = toBytes(value, path)

  if (bytes.length !== length) {
    throw invalid(path, `Expected ${length} bytes, received ${bytes.length}`)
  }

  const padding = new Uint8Array(32 - length)

  return align === 'left'
    ? concatBytes(bytes, padding)
    : concatBytes(padding, bytes)
}

const encodeArray = (
  value: unknown,
  { type, length, path }: { type: string; length: string; path: string },
  types: Eip712Types,
): Uint8Array => {
  if (!Array.isArray(value) || (length && value.length !== Number(length))) {
    throw invalid(path, `Expected an array of ${type}[${length}]`)
  }

  return keccak_256(
    concatBytes(
      ...value.map((entry: unknown, index) =>
        encodeValue(type, entry, types, `${path}.${index}`),
      ),
    ),
  )
}

const encodeValue = (
  type: string,
  value: unknown,
  types: Eip712Types,
  path: string,
): Uint8Array => {
  const [, arrayType, length = ''] = ARRAY_TYPE.exec(type) ?? []

  if (arrayType) {
    return encodeArray(value, { type: arrayType, length, path }, types)
  }

  if (types[type]) {
    return hashStruct(type, value, types, path)
  }

  if (type === 'string') {
    if (typeof value !== 'string') {
      throw invalid(path, 'Expected a string')
    }

    return keccak_256(utf8ToBytes(value))
  }

  if (type === 'bool') {
    if (typeof value !== 'boolean') {
      throw invalid(path, 'Expected a boolean')
    }

    return encodeInteger('uint256', value ? 1 : 0, path)
  }

  if (type === 'bytes') {
    return keccak_256(toBytes(value, path))
  }

  if (type === 'address') {
    return encodeFixedBytes(value, path, { length: 20, align: 'right' })
  }

  if (/^u?int\d*$/.test(type)) {
    return encodeInteger(type, value, path)
  }

  const fixedLength = Number(/^bytes(\d+)$/.exec(type)?.[1])

  if (fixedLength >= 1 && fixedLength <= 32) {
    return encodeFixedBytes(value, path, { length: fixedLength, align: 'left' })
  }

  throw invalid(path, `Unknown EIP-712 type: ${type}`)
}

const hashStruct = (
  type: string,
  value: unknown,
  types: Eip712Types,
  path: string,
): Uint8Array => {
  if (!isRecord(value)) {
    throw invalid(path, `Expected an object of type ${type}`)
  }

  const fields = types[type]

  if (!fields) {
    throw invalid(path, `Unknown EIP-712 type: ${type}`)
  }

  return keccak_256(
    concatBytes(
      keccak_256(utf8ToBytes(encodeType(type, types))),
      ...fields.map((field) =>
        encodeValue(
          field.type,
          value[field.name],
          types,
          `${path}.${field.name}`,
        ),
      ),
    ),
  )
}

/** The digest that wallets sign, using the domain types in `types`. */
export const hashTypedData = ({
  types,
  domain,
  message,
  primaryType,
}: TypedData): Uint8Array =>
  keccak_256(
    concatBytes(
      new Uint8Array([0x19, 0x01]),
      hashStruct(DOMAIN_TYPE, domain, types, 'domain'),
      // A payload of only a domain has no message.
      ...(primaryType === DOMAIN_TYPE
        ? []
        : [hashStruct(primaryType, message, types, 'message')]),
    ),
  )

/**
 * Recovers the compressed public key of whoever signed the typed data. Always
 * check it against the expected address: a signature over other data recovers
 * to some other key instead of failing.
 */
export const recoverTypedDataPubKey = (
  typedData: TypedData,
  signature: Hex | string,
): Uint8Array => recoverPubKey(hashTypedData(typedData), signature)
