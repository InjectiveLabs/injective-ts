import * as v from 'valibot'
import { createSubaccountIdSchema } from '../trading/schemas.js'
import { isDefaultSubaccountId } from '../../encoding/subaccount.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { resolveSender, assertOwnSubaccount } from '../trading/parties.js'
import {
  isValidAmount,
  resolveAmount,
  INVALID_AMOUNT,
  createCoinEntries,
} from '../bank/coins.js'
import {
  SignerError,
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type { CoinRequest } from '../bank/coins.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'
import type {
  SubaccountFundsRequest as EncodedFunds,
  SubaccountTransferRequest as EncodedTransfer,
} from '../../encoding/exchange-messages.js'

export type SubaccountFundsRequest = CoinRequest & {
  /**
   * A subaccount of the sender. Not subaccount `0`, which already spends the
   * bank balance.
   */
  readonly subaccountId: string
}

export type TransferBetweenSubaccountsRequest = CoinRequest & {
  /** A subaccount of the sender. Not subaccount `0`. */
  readonly sourceSubaccountId: string
  /** Another subaccount of the sender. Not subaccount `0`. */
  readonly destinationSubaccountId: string
}

export type TransferToSubaccountRequest = CoinRequest & {
  /** A subaccount of the sender. Not subaccount `0`. */
  readonly sourceSubaccountId: string
  /** A subaccount of any account. */
  readonly destinationSubaccountId: string
}

export type SenderRequest = {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

export type PrepareFundsError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareFundsError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

type PrepareParams<Request, Encoded> = {
  readonly request: Request
  readonly options?: RequestOptions
  readonly encode: (request: Encoded) => EncodedMsg
}

type TransferParams = PrepareParams<
  (TransferBetweenSubaccountsRequest | TransferToSubaccountRequest) &
    SenderRequest,
  EncodedTransfer
> & {
  readonly isExternal: boolean
}

const NO_DEFAULT_SUBACCOUNT =
  'Subaccount `0` can not hold a balance of its own, because it spends the ' +
  'bank balance. Expected another subaccount'

const createFundedSubaccountSchema = () =>
  v.pipe(
    createSubaccountIdSchema(),
    v.check((id) => !isDefaultSubaccountId(id), NO_DEFAULT_SUBACCOUNT),
  )

const createFundsEntries = () => ({
  ...createCoinEntries(),
  sender: v.optional(createAddressSchema()),
})

const createFundsSchema = () =>
  v.pipe(
    v.object({
      ...createFundsEntries(),
      subaccountId: createFundedSubaccountSchema(),
    }),
    v.forward(
      v.check((coin) => isValidAmount(coin), INVALID_AMOUNT),
      ['amount'],
    ),
  )

const createTransferSchema = (isExternal: boolean) =>
  v.pipe(
    v.object({
      ...createFundsEntries(),
      sourceSubaccountId: createFundedSubaccountSchema(),
      destinationSubaccountId: isExternal
        ? createSubaccountIdSchema()
        : createFundedSubaccountSchema(),
    }),
    v.forward(
      v.check((coin) => isValidAmount(coin), INVALID_AMOUNT),
      ['amount'],
    ),
    v.forward(
      v.check(
        ({ sourceSubaccountId, destinationSubaccountId }) =>
          sourceSubaccountId !== destinationSubaccountId,
        'Expected another subaccount than the source',
      ),
      ['destinationSubaccountId'],
    ),
  )

export const prepareFunds = async (
  context: PrepareContext,
  {
    encode,
    options,
    request,
  }: PrepareParams<SubaccountFundsRequest & SenderRequest, EncodedFunds>,
): Promise<EncodedMsg> => {
  const {
    sender: from,
    subaccountId,
    ...coin
  } = validateInput(createFundsSchema(), request)
  const sender = await resolveSender(context, from, options)

  assertOwnSubaccount(sender, subaccountId)

  const units = await resolveAmount(context, coin, 'amount', options)

  return encode({
    sender,
    subaccountId,
    amount: { denom: coin.denom, amount: units.toString() },
  })
}

export const prepareTransfer = async (
  context: PrepareContext,
  { encode, options, request, isExternal }: TransferParams,
): Promise<EncodedMsg> => {
  const {
    sender: from,
    sourceSubaccountId,
    destinationSubaccountId,
    ...coin
  } = validateInput(createTransferSchema(isExternal), request)
  const sender = await resolveSender(context, from, options)

  assertOwnSubaccount(sender, sourceSubaccountId, 'sourceSubaccountId')

  if (!isExternal) {
    assertOwnSubaccount(
      sender,
      destinationSubaccountId,
      'destinationSubaccountId',
    )
  }

  const units = await resolveAmount(context, coin, 'amount', options)

  return encode({
    sender,
    sourceSubaccountId,
    destinationSubaccountId,
    amount: { denom: coin.denom, amount: units.toString() },
  })
}
