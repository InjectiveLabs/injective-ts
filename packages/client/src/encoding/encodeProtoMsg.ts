import { toJsonFields, toProtoJsonFields } from './toProtoJsonFields.js'
import type { MessageType, PartialMessage } from '@protobuf-ts/runtime'
import type { AminoMsg, EncodedMsg } from '../types/index.js'

export type EncodeProtoMsgParams<Message extends object> = {
  /** The message type that `protobuf-ts` generated. */
  readonly type: MessageType<Message>
  /** Fields that are left out get their default value. */
  readonly message: PartialMessage<Message>
  /**
   * The name of the message in Amino, e.g. `cosmos-sdk/MsgSend`. Without it and
   * without `toAmino`, Amino wallets can't sign the message.
   */
  readonly aminoType?: string
  /**
   * The fields as the chain writes them in JSON, in the order of the proto. For
   * messages in which that is not what `protobuf-ts` writes, such as those with
   * an `Any`, a decimal, a duration, a timestamp, or bytes that the chain writes
   * as JSON, like the `msg` of a contract.
   */
  readonly toProtoJson?: () => Record<string, unknown>
  /** For messages whose Amino JSON is not what `protobuf-ts` writes. */
  readonly toAmino?: () => AminoMsg
  /**
   * The EIP-712 V1 types of the fields that are not what their JSON looks like,
   * e.g. `{ expiration_block: 'int64' }`. Pass `{}` when there are none. Without
   * it, the message can't be signed with V1, as a wrong type only fails on chain.
   */
  readonly eip712V1FieldTypes?: Readonly<Record<string, string>>
}

/**
 * Encodes a message of a generated `protobuf-ts` type, to send it with
 * `client.tx.send`, batch it or simulate it. Every wallet can sign it, except
 * Amino ones without `aminoType` and EIP-712 V1 without `eip712V1FieldTypes`.
 *
 * The JSON that EIP-712 and Amino wallets sign has to be what the chain writes,
 * or the signature is rejected there. Pass `toProtoJson` and `toAmino` when the
 * type alone does not tell it. The CosmWasm messages with a `msg` are refused
 * without them.
 *
 * @example
 * ```ts
 * const msg = encodeProtoMsg({
 *   type: MsgBurn,
 *   aminoType: 'injective/tokenfactory/burn',
 *   message: { sender: 'inj1...', amount: { denom, amount: '1' } },
 * })
 * ```
 */
export const encodeProtoMsg = <Message extends object>({
  type,
  message,
  toAmino,
  aminoType,
  toProtoJson,
  eip712V1FieldTypes,
}: EncodeProtoMsgParams<Message>): EncodedMsg => {
  const typeUrl = `/${type.typeName}`
  const complete = type.create(message)
  const toDefaultAmino =
    aminoType === undefined
      ? undefined
      : () => ({
          type: aminoType,
          value: toJsonFields(type, complete, { enumAsInteger: true }),
        })
  const encodeAmino = toAmino ?? toDefaultAmino

  return {
    typeUrl,
    value: type.toBinary(complete),
    toProtoJson: () => ({
      '@type': typeUrl,
      ...(toProtoJson?.() ?? toProtoJsonFields(type, complete)),
    }),
    ...(encodeAmino && { toAmino: encodeAmino }),
    ...(eip712V1FieldTypes
      ? { eip712V1FieldTypes }
      : { eip712V1UnsupportedReason: 'it has no `eip712V1FieldTypes`' }),
  }
}
