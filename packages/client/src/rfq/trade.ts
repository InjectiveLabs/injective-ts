import * as v from 'valibot'
import { InjectiveRfqGwRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_gw_rpc_pb.client'
import { resolveOrder } from './order.js'
import { createUuid } from './randomId.js'
import { resolveContract } from './config.js'
import { TxWriteError } from '../tx/errors.js'
import { bytesToHex } from '../encoding/hex.js'
import { isRecord } from '../encoding/isRecord.js'
import { parseRfqFills } from './parseRfqFills.js'
import { executePrepared } from '../tx/prepared.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { encodeAcceptQuote } from './acceptQuote.js'
import { isRefusal, writeToRfq } from './service.js'
import { validateInput } from '../extension/index.js'
import { prepareExec } from '../actions/authz/index.js'
import { assertTxOptions } from '../actions/schemas.js'
import { createPositiveNumberSchema } from '../tx/index.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { encodeExecuteCompat } from '../actions/wasm/prepareExecute.js'
import {
  NoQuotesError,
  RfqRefusedError,
  QuotesExpiredError,
  isDefinitelyNotExecuted,
} from './errors.js'
import {
  ChainError,
  GrpcTransportError,
  InjectiveClientError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type {
  PrepareResponse,
  PrepareAutoSignResponse,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_gw_rpc_pb'
import type { RfqConfigOptions } from './config.js'
import type { ErrorGuard } from '../errors/index.js'
import type { RfqTradeResult } from './tradeSigned.js'
import type { RfqOrder, ResolvedRfqOrder } from './order.js'
import type { RfqCallParams, RfqRequestOptions } from './service.js'
import type { PreparedCall, PreparationSigner } from '../tx/prepared.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
  WaitForTxOptions,
  SigningClientContext,
} from '../types/index.js'

const DEFAULT_QUOTES_WAIT_MS = 1_000
const MAX_QUOTES_WAIT_MS = 5_000

type ServerOption = 'gas' | 'feeMode' | 'timeoutBlocks' | 'timeoutHeight'

export type TradeOptions = Omit<ExecuteTxOptions, ServerOption> &
  RfqConfigOptions & {
    /**
     * For how long the server collects quotes. Defaults to a second, and can be
     * at most 5 seconds. Other transactions of the account wait for it.
     */
    readonly quotesWaitMs?: number
  }

/** A trade that the node accepted, and that is not in a block yet. */
export type RfqTradeHandle = {
  readonly txHash: string
  /**
   * Waits until the trade is in a block, and reads its fills. It may still be
   * included after a `TimeoutError`, so wait again instead of trading again.
   * Only a `ChainError` means that it failed. An invalid option is an
   * `AmbiguousBroadcastError` here, because the trade was sent already.
   *
   * @example
   * ```ts
   * const { filledQuantity } = await handle.waitForInclusion()
   * ```
   *
   * @throws `TradeError`
   */
  waitForInclusion(options?: WaitForTxOptions): Promise<RfqTradeResult>
}

export type TradeError =
  | TxWriteError
  | NoQuotesError
  | RfqRefusedError
  | QuotesExpiredError

export const TradeError: ErrorGuard<TradeError> = {
  isError: (error): error is TradeError =>
    TxWriteError.isError(error) ||
    error instanceof NoQuotesError ||
    error instanceof RfqRefusedError ||
    error instanceof QuotesExpiredError,
}

const createServerOptionSchema = () =>
  v.optional(v.undefined('The server decides this for a trade'))

const createOptionsSchema = () =>
  v.object({
    gas: createServerOptionSchema(),
    feeMode: createServerOptionSchema(),
    timeoutBlocks: createServerOptionSchema(),
    timeoutHeight: createServerOptionSchema(),
    quotesWaitMs: v.optional(
      v.pipe(createPositiveNumberSchema(), v.maxValue(MAX_QUOTES_WAIT_MS)),
      DEFAULT_QUOTES_WAIT_MS,
    ),
  })

const NO_QUOTES = /no quotes received|quotes could not fill/i
const EXPIRED = /quotes expired|request expired/i
/** Ends each failure of a request that the server took. */
const HAS_RFQ_ID = /\[rfqID: /

const toTradeError = (error: unknown): unknown => {
  if (!(error instanceof GrpcTransportError)) {
    return error
  }

  const { code, message } = error
  const options = { code, cause: error }

  if (NO_QUOTES.test(message)) {
    return new NoQuotesError(message, options)
  }

  if (EXPIRED.test(message)) {
    return new QuotesExpiredError(message, options)
  }

  return HAS_RFQ_ID.test(message) ||
    error.cause instanceof ChainError ||
    isRefusal(error)
    ? new RfqRefusedError(message, options)
    : error
}

const prepare = async <Result>(
  call: () => Promise<Result>,
): Promise<Result> => {
  try {
    return await call()
  } catch (error) {
    throw toTradeError(error)
  }
}

const isSameJson = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length && a.every((entry, i) => isSameJson(entry, b[i]))
    )
  }

  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a)

    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && isSameJson(a[key], b[key]))
    )
  }

  return a === b
}

/**
 * Expects the order as it was asked for, with any quotes. The makers signed
 * those, and the contract checks that and the worst price.
 */
const assertAcceptQuote = (json: string, order: ResolvedRfqOrder): void => {
  let call: unknown

  try {
    call = JSON.parse(json)
  } catch (cause) {
    throw new UnexpectedResponseError(
      'The server prepared a contract call that is not JSON',
      { cause },
    )
  }

  const prepared = isRecord(call) ? call.accept_quote : undefined

  if (
    !isRecord(call) ||
    !isRecord(prepared) ||
    !Array.isArray(prepared.quotes) ||
    prepared.quotes.length === 0 ||
    !Number.isSafeInteger(prepared.rfq_id)
  ) {
    throw new UnexpectedResponseError('The server did not prepare a trade')
  }

  const { accept_quote: requested } = encodeAcceptQuote({
    order,
    quotes: [],
    rfqId: BigInt(prepared.rfq_id as number),
  })

  if (
    !isSameJson(
      // The contract takes a missing nonce as 0.
      { ...call, accept_quote: { subaccount_nonce: 0, ...prepared } },
      { accept_quote: { ...requested, quotes: prepared.quotes } },
    )
  ) {
    throw new UnexpectedResponseError('The server prepared another trade')
  }
}

const createCall = (
  context: SigningClientContext,
  {
    order,
    taker,
    contract,
    quotesWaitMs,
  }: {
    readonly taker: string
    readonly contract: string
    readonly order: ResolvedRfqOrder
    readonly quotesWaitMs: number
  },
  { memo = '', ...options }: RfqRequestOptions & { readonly memo?: string },
): PreparedCall => {
  const { cid = '', unfilledAction, ...terms } = order

  const encodeCall = (msg: string) =>
    encodeExecuteCompat({ msg, contract, funds: '', sender: taker })

  const callGateway = <Result extends object>(
    call: RfqCallParams<InjectiveRfqGwRPCClient, Result>['call'],
  ): Promise<Result> =>
    writeToRfq(
      context,
      { call, endpoint: 'gateway', service: InjectiveRfqGwRPCClient },
      options,
    )

  const createRequest = ({ payerPosition }: PreparationSigner) => ({
    ...terms,
    cid,
    memo: '',
    expiry: 0n,
    simulate: false,
    txBodyMemo: memo,
    takerSignature: '',
    takerAddress: taker,
    // The server refuses one that it had before.
    clientId: createUuid(),
    quotesWaitTimeMs: BigInt(Math.ceil(quotesWaitMs)),
    feePayerAccountNumber: payerPosition?.accountNumber ?? 0n,
    feePayerAccountSequence: payerPosition?.sequence ?? 0n,
    ...(unfilledAction && {
      unfilledAction:
        unfilledAction.type === 'limit'
          ? { limit: { price: unfilledAction.price } }
          : { market: {} },
    }),
  })

  const createTakerRequest = (signer: PreparationSigner) => ({
    ...createRequest(signer),
    takerPubKey: bytesToHex(signer.pubKey),
    takerAccountSequence: signer.position.sequence,
    takerAccountNumber: signer.position.accountNumber,
  })

  return {
    sender: taker,
    standIn: encodeCall(
      JSON.stringify(encodeAcceptQuote({ order, rfqId: 0n, quotes: [] })),
    ),
    verifyCall: (json, session) => {
      assertAcceptQuote(json, order)

      const msg = encodeCall(json)

      return session
        ? prepareExec(context, { msgs: [msg], grantee: session.address })
        : msg
    },
    prepareTx: async (signer, { isSession }) => {
      const { tx, feePayer, feePayerAccountNumber } = await prepare<
        PrepareResponse | PrepareAutoSignResponse
      >(() =>
        isSession
          ? callGateway((service, rpcOptions) =>
              service.prepareAutoSign(
                {
                  request: {
                    ...createRequest(signer),
                    autosignAddress: signer.address,
                    autosignPubKey: bytesToHex(signer.pubKey),
                    autosignAccountSequence: signer.position.sequence,
                    autosignAccountNumber: signer.position.accountNumber,
                  },
                },
                rpcOptions,
              ),
            )
          : callGateway((service, rpcOptions) =>
              service.prepare(
                { request: createTakerRequest(signer) },
                rpcOptions,
              ),
            ),
      )

      return { tx, feePayer, payerAccountNumber: feePayerAccountNumber }
    },
    prepareTypedData: (signer, { eip712Version, typedDataChainId }) =>
      prepare(() =>
        callGateway((service, rpcOptions) =>
          service.prepareEip712(
            {
              request: {
                ...createTakerRequest(signer),
                gas: 0n,
                eip712Wrapper: eip712Version,
                ethChainId: BigInt(typedDataChainId),
              },
            },
            rpcOptions,
          ),
        ),
      ),
  }
}

const readTrade = (
  receipt: TxReceipt,
  { taker, contract }: { readonly taker: string; readonly contract: string },
): RfqTradeResult => {
  const { txHash } = receipt
  let cause: unknown

  try {
    const execution = parseRfqFills(receipt, { contract }).find(
      (candidate) => candidate.taker === taker,
    )

    if (execution) {
      return { ...execution, receipt }
    }
  } catch (error) {
    if (!(error instanceof InjectiveClientError)) {
      throw error
    }

    cause = error
  }

  throw new AmbiguousBroadcastError(
    'The transaction succeeded, but what it traded can not be read',
    { cause, txHash },
  )
}

const waitForTrade = async (
  { txHash, waitForInclusion }: BroadcastHandle,
  options?: WaitForTxOptions,
): Promise<TxReceipt> => {
  try {
    return await waitForInclusion(options)
  } catch (error) {
    if (error instanceof ChainError || !isDefinitelyNotExecuted(error)) {
      throw error
    }

    throw new AmbiguousBroadcastError(
      'The transaction was sent, but waiting for it failed',
      { txHash, cause: error },
    )
  }
}

const isHandle = (sent: TxReceipt | BroadcastHandle): sent is BroadcastHandle =>
  'waitForInclusion' in sent

/**
 * Trades against the quotes of market makers. The server collects the quotes,
 * prepares the transaction and pays its fee. It is checked before it is signed,
 * so nothing but this order can be executed. Resolves with the fills once the
 * transaction is in a block or, with `confirm: 'broadcast'`, with a handle.
 *
 * **It can fill less than asked for, or nothing**: check `filledQuantity`.
 *
 * After an `AmbiguousBroadcastError` the trade may still happen: look up its
 * `txHash` before trading again. `isDefinitelyNotExecuted` tells which errors
 * leave no such doubt.
 *
 * @example
 * ```ts
 * const { filledQuantity, averagePrice } = await trade(client, {
 *   marketId: '0x...',
 *   direction: 'long',
 *   quantity: '10',
 *   margin: '50',
 *   worstPrice: '25.5',
 * })
 * ```
 *
 * @throws {@link TradeError}
 */
export function trade(
  context: SigningClientContext,
  request: RfqOrder,
  options?: TradeOptions & { readonly confirm?: 'included' },
): Promise<RfqTradeResult>
/** Resolves with a handle once the node accepted the transaction. */
export function trade(
  context: SigningClientContext,
  request: RfqOrder,
  options: TradeOptions & { readonly confirm: 'broadcast' },
): Promise<RfqTradeHandle>
/** Resolves with what `options.confirm` asks for. */
export function trade(
  context: SigningClientContext,
  request: RfqOrder,
  options?: TradeOptions,
): Promise<RfqTradeResult | RfqTradeHandle>
export async function trade(
  context: SigningClientContext,
  request: RfqOrder,
  options: TradeOptions = {},
): Promise<RfqTradeResult | RfqTradeHandle> {
  const order = resolveOrder(request)
  const { quotesWaitMs } = validateInput(createOptionsSchema(), options)
  const { config, quotesWaitMs: _quotesWaitMs, ...txOptions } = options

  assertTxOptions(txOptions)

  const { memo, signal, headers, timeout } = txOptions
  const contract = resolveContract(context[CLIENT_INTERNAL].network, 'rfq', {
    config,
  })
  const taker = await resolveSignerAddress(context, 'signer', signal)
  const parties = { taker, contract }
  const sent = await executePrepared(
    context,
    createCall(
      context,
      { ...parties, order, quotesWaitMs },
      { memo, config, signal, headers, timeout },
    ),
    txOptions,
  )

  return isHandle(sent)
    ? {
        txHash: sent.txHash,
        waitForInclusion: async (waitOptions) =>
          readTrade(await waitForTrade(sent, waitOptions), parties),
      }
    : readTrade(sent, parties)
}
