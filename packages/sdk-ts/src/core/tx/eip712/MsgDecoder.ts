import { toHumanReadable } from '@injectivelabs/utils'
import * as InjectiveExchangeV1Beta1TxPb from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v1beta1/tx_pb'
import { getInjectiveAddress } from '../../../utils/index.js'
import { toUtf8, uint8ArrayToHex } from '../../../utils/encoding.js'
import {
  MsgSignData,
  MsgDecreasePositionMargin,
  MsgIncreasePositionMargin,
} from '../../modules/exchange/index.js'
import type * as GoogleProtobufAnyPb from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import type { Msgs } from '../../modules/msgs.js'

// Rebuilds the message from its proto, so a value the message scales in toProto (the margin
// amount, x 1e18) is scaled back to what fromJSON takes. The margin types match exactly: v2 has the
// same wire bytes but other units, so reading it as v1beta1 would verify a message nobody signed.
export class MsgDecoder {
  static decode(message: GoogleProtobufAnyPb.Any): Msgs {
    const type = message.typeUrl

    switch (true) {
      case type === '/injective.exchange.v1beta1.MsgIncreasePositionMargin': {
        const msg =
          InjectiveExchangeV1Beta1TxPb.MsgIncreasePositionMargin.fromBinary(
            message.value,
          )

        return MsgIncreasePositionMargin.fromJSON({
          marketId: msg.marketId,
          injectiveAddress: msg.sender,
          srcSubaccountId: msg.sourceSubaccountId,
          dstSubaccountId: msg.destinationSubaccountId,
          amount: toHumanReadable(msg.amount).toFixed(),
        })
      }

      case type === '/injective.exchange.v1beta1.MsgDecreasePositionMargin': {
        const msg =
          InjectiveExchangeV1Beta1TxPb.MsgDecreasePositionMargin.fromBinary(
            message.value,
          )

        return MsgDecreasePositionMargin.fromJSON({
          marketId: msg.marketId,
          injectiveAddress: msg.sender,
          srcSubaccountId: msg.sourceSubaccountId,
          dstSubaccountId: msg.destinationSubaccountId,
          amount: toHumanReadable(msg.amount).toFixed(),
        })
      }

      case type.includes('MsgSignData'): {
        const msg = InjectiveExchangeV1Beta1TxPb.MsgSignData.fromBinary(
          message.value,
        )

        return MsgSignData.fromJSON({
          data: toUtf8(msg.data),
          sender: getInjectiveAddress(uint8ArrayToHex(msg.signer)),
        })
      }

      default:
        throw new Error('Unknown message type')
    }
  }
}
