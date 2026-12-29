import * as v from 'valibot'
import { InjectiveRfqGwRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_gw_rpc_pb.client'
import { planSetup } from './setup.js'
import { createUuid } from './randomId.js'
import { sleep } from '../transport/index.js'
import { resolveContract } from './config.js'
import { TxWriteError } from '../tx/errors.js'
import { bytesToHex } from '../encoding/hex.js'
import { throwIfAborted } from '../tx/async.js'
import { fetchTx } from '../actions/tx/index.js'
import { parseRfqFills } from './parseRfqFills.js'
import { parseUnits } from '../encoding/decimal.js'
import { validateInput } from '../extension/index.js'
import { signTypedData } from '../actions/signer/index.js'
import { createPositiveNumberSchema } from '../tx/index.js'
import { resolveOffchainSigner } from './offchainSigner.js'
import { SignWith, CLIENT_INTERNAL } from '../types/index.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import {
  SIGNED_REQUEST_VERSION,
  buildSignedRequestTypedData,
} from './typedData.js'
import {
  isRefusal,
  writeToRfq,
  isDuplicate,
  readFromRfq,
  missingAnswer,
} from './service.js'
import {
  toSettlement,
  createClientIdSchema,
  experimental_fetchSettlement,
} from './settlement.js'
import {
  invalid,
  TransportError,
  ValidationError,
  UnexpectedResponseError,
} from '../errors/index.js'
import {
  hasOneMargin,
  NEEDS_ONE_MARGIN,
  createOrderEntries,
  createCanonicalDecimalSchema,
} from './order.js'
import {
  NoQuotesError,
  RfqRefusedError,
  QuotesExpiredError,
  RfqSetupRequiredError,
  SettlementUncertainError,
} from './errors.js'
import type { SetupPlan } from './setup.js'
import type { RfqSignedOrder } from './order.js'
import type { ErrorGuard } from '../errors/index.js'
import type { RfqSettlement } from './settlement.js'
import type { RfqRequestOptions } from './service.js'
import type { RfqExecution } from './parseRfqFills.js'
import type { SignedRfqRequest } from './typedData.js'
import type { TxReceipt, SigningClientContext } from '../types/index.js'

const DECIMALS = 18
const REQUEST_ID_BYTES = 32
const DEFAULT_LIFETIME_MS = 10_000
const DEFAULT_QUOTES_WAIT_MS = 1_000
const POLL_INTERVAL_MS = 500
/**
 * After the deadline, the contract refuses the request. The block before it may
 * take this long to show up.
 */
const GRACE_MS = 15_000

export type TradeSignedRequest = RfqSignedOrder & {
  /** Not executed when less than this can be filled. Defaults to `quantity`. */
  readonly minFillQuantity?: string
  /** The highest fee rate to accept, e.g. `0.001`. No limit when omitted. */
  readonly maxFeeRate?: string
  /**
   * The most that it may cost, in the quote token. No limit when omitted. For a
   * reduce-only order, it doesn't include the fee of the exchange.
   */
  readonly maxTakerFunds?: string
}

export type TradeSignedOptions = Omit<RfqRequestOptions, 'retries'> & {
  /** Like that of a transaction. */
  readonly signWith?: SignWith
  /**
   * A UUID to find the settlement by, e.g. after a reload. It must not be used
   * for another request, which is an `RfqRefusedError`. Defaults to a random
   * one.
   */
  readonly clientId?: string
  /**
   * For how long it can be executed, also in case nobody waits any more.
   * Defaults to 10 seconds, or less if the server allows less.
   */
  readonly expiresInMs?: number
  /** For how long the server collects quotes. Defaults to a second. */
  readonly quotesWaitMs?: number
}

export type RfqTradeResult = RfqExecution & {
  readonly receipt: TxReceipt
}

const toUnits = (value: string): bigint => parseUnits(value, DECIMALS)

const createRequestSchema = () =>
  v.pipe(
    v.object({
      ...createOrderEntries(),
      maxFeeRate: v.optional(createCanonicalDecimalSchema()),
      maxTakerFunds: v.optional(createCanonicalDecimalSchema()),
      minFillQuantity: v.optional(createCanonicalDecimalSchema()),
      unfilledAction: v.optional(
        v.undefined('A signed trade has no `unfilledAction`'),
      ),
    }),
    v.forward(
      v.check((order) => hasOneMargin(order), NEEDS_ONE_MARGIN),
      ['margin'],
    ),
    v.forward(
      v.check(
        ({ quantity, minFillQuantity = quantity }) =>
          toUnits(minFillQuantity) <= toUnits(quantity),
        'Expected at most the whole quantity',
      ),
      ['minFillQuantity'],
    ),
  )

const createOptionsSchema = () =>
  v.object({
    clientId: v.optional(createClientIdSchema()),
    timeout: v.optional(createPositiveNumberSchema()),
    expiresInMs: v.optional(createPositiveNumberSchema()),
    quotesWaitMs: v.optional(createPositiveNumberSchema()),
    signWith: v.optional(v.picklist([SignWith.session, SignWith.wallet])),
  })

export type TradeSignedError =
  | TxWriteError
  | NoQuotesError
  | RfqRefusedError
  | QuotesExpiredError
  | RfqSetupRequiredError
  | SettlementUncertainError

export const TradeSignedError: ErrorGuard<TradeSignedError> = {
  isError: (error): error is TradeSignedError =>
    TxWriteError.isError(error) ||
    error instanceof NoQuotesError ||
    error instanceof RfqRefusedError ||
    error instanceof QuotesExpiredError ||
    error instanceof RfqSetupRequiredError ||
    error instanceof SettlementUncertainError,
}

const fetchConfig = async (
  context: SigningClientContext,
  options: RfqRequestOptions,
) => {
  const { network } = context[CLIENT_INTERNAL]
  const { contractAddress, ...config } = await readFromRfq(
    context,
    {
      endpoint: 'gateway',
      service: InjectiveRfqGwRPCClient,
      call: (service, rpcOptions) => service.getSignedRfqConfig({}, rpcOptions),
    },
    options,
  )
  const contract = resolveContract(network, 'rfq', options)

  if (contractAddress !== contract) {
    throw new UnexpectedResponseError(
      `The server settles with the contract ${contractAddress}, not ${contract}`,
    )
  }

  return {
    contract,
    allowedRelayer: config.allowedRelayer,
    maxLifetimeMs: Number(config.maxTtlMs),
    maxQuotesWaitMs: Number(config.maxQuoteWaitMs),
    evmChainIds: config.evmChainIds.map(Number),
  }
}

const atMost = (path: string, value: number, max: number): number => {
  if (value > max) {
    throw invalid(
      path,
      `Expected at most ${max}, which is what the server allows`,
    )
  }

  return value
}

type RequestIdentity = {
  readonly taker: string
  readonly contract: string
  readonly requestId: string
}

const NO_QUOTES = /no (?:valid )?quotes received/i
const EXPIRED = /expired|deadline has already passed/i
const MISSING_GRANTS = /missing required authz grants/i

const toFinalError = ({ status, error = '' }: RfqSettlement): Error => {
  if (NO_QUOTES.test(error)) {
    return new NoQuotesError(error)
  }

  if (status === 'expired' || EXPIRED.test(error)) {
    return new QuotesExpiredError(error || 'The request expired')
  }

  return new RfqRefusedError(error || 'The request was not executed')
}

const toRefusal = async (
  context: SigningClientContext,
  { taker, subaccountNonce }: SignedRfqRequest,
  error: Error & { readonly code?: string | number },
  options: RfqRequestOptions,
): Promise<Error> => {
  const { code, message } = error

  if (MISSING_GRANTS.test(message)) {
    const { missing } = await planSetup(
      context,
      {
        features: [
          'signedTrade',
          ...(subaccountNonce > 0 ? (['otherSubaccounts'] as const) : []),
        ],
        renewThresholdSeconds: 0n,
        trader: taker as `inj1${string}`,
      },
      options,
    ).catch((): Pick<SetupPlan, 'missing'> => ({ missing: [] }))

    return new RfqSetupRequiredError(message, { code, missing, cause: error })
  }

  if (NO_QUOTES.test(message)) {
    return new NoQuotesError(message, { code, cause: error })
  }

  return EXPIRED.test(message)
    ? new QuotesExpiredError(message, { code, cause: error })
    : new RfqRefusedError(message, { code, cause: error })
}

const submit = async (
  context: SigningClientContext,
  {
    request,
    clientId,
    evmChainId,
    quotesWaitMs,
    signature,
  }: {
    readonly request: SignedRfqRequest
    readonly clientId: string
    readonly evmChainId: number
    readonly quotesWaitMs: number
    readonly signature: string
  },
  options: RfqRequestOptions,
): Promise<RfqSettlement | undefined> => {
  try {
    const settlement = await writeToRfq(
      context,
      {
        endpoint: 'gateway',
        service: InjectiveRfqGwRPCClient,
        call: (service, rpcOptions) =>
          service.createSignedRfqSettlement(
            {
              request: {
                clientId,
                cid: request.cid ?? '',
                takerSignature: signature,
                quoteWaitTimeMs: BigInt(quotesWaitMs),
                signedRequest: {
                  schemaVersion: SIGNED_REQUEST_VERSION,
                  evmChainId: BigInt(evmChainId),
                  taker: request.taker,
                  requestId: bytesToHex(request.requestId),
                  createdAtMs: request.createdAtMs,
                  deadlineMs: request.deadlineMs,
                  marketId: request.marketId,
                  subaccountNonce: request.subaccountNonce,
                  direction: request.direction,
                  quantity: request.quantity,
                  margin: request.margin,
                  worstPrice: request.worstPrice,
                  minTotalFillQuantity: request.minFillQuantity,
                  cid: request.cid ?? '',
                  allowedRelayer: request.allowedRelayer,
                  maxFeeRate: request.maxFeeRate ?? '',
                  maxTotalTakerFunds: request.maxTakerFunds ?? '',
                },
              },
            },
            rpcOptions,
          ),
      },
      options,
    )

    return toSettlement(settlement)
  } catch (error) {
    if (isRefusal(error)) {
      throw await toRefusal(context, request, error, options)
    }

    if (isDuplicate(error)) {
      throw reusedClientId(error)
    }

    if (
      error instanceof TransportError ||
      error instanceof UnexpectedResponseError
    ) {
      return undefined
    }

    throw error
  }
}

const reusedClientId = (cause?: unknown): RfqRefusedError =>
  new RfqRefusedError('The `clientId` was used for another request', {
    cause,
    code: 'ALREADY_EXISTS',
  })

const findExecution = async (
  context: SigningClientContext,
  { txHash }: RfqSettlement,
  { taker, contract, requestId }: RequestIdentity,
  options: RfqRequestOptions,
): Promise<RfqTradeResult | undefined> => {
  if (!txHash) {
    return undefined
  }

  try {
    const receipt = await fetchTx(context, { hash: txHash }, options)

    if (receipt.code !== 0) {
      return undefined
    }

    const executions = parseRfqFills(receipt, { contract }).filter(
      (candidate) => candidate.taker === taker,
    )
    const execution = executions.find(
      (candidate) => candidate.requestId === requestId,
    )

    if (!execution && executions.length > 0) {
      throw executions.every((candidate) => candidate.requestId)
        ? reusedClientId()
        : missingAnswer('the request that was executed')
    }

    return execution && { ...execution, receipt }
  } catch (error) {
    if (error instanceof TransportError) {
      return undefined
    }

    throw error
  }
}

const resolveSettlement = async (
  context: SigningClientContext,
  first: RfqSettlement | undefined,
  {
    clientId,
    deadline,
    ...identity
  }: RequestIdentity & {
    readonly clientId: string
    readonly deadline: number
  },
  options: RfqRequestOptions,
): Promise<RfqTradeResult> => {
  let settlement = first

  for (;;) {
    throwIfAborted(options.signal)

    if (settlement) {
      const execution = await findExecution(
        context,
        settlement,
        identity,
        options,
      )

      if (execution) {
        return execution
      }

      if (settlement.status === 'failed' || settlement.status === 'expired') {
        throw toFinalError(settlement)
      }
    }

    const isOver = Date.now() > deadline + GRACE_MS

    try {
      settlement = await experimental_fetchSettlement(
        context,
        { clientId },
        options,
      )

      if (isOver && !settlement) {
        throw new RfqRefusedError('The server did not take the request')
      }
    } catch (error) {
      if (!(error instanceof TransportError)) {
        throw error
      }
    }

    if (
      isOver &&
      settlement?.status !== 'failed' &&
      settlement?.status !== 'expired'
    ) {
      const execution =
        settlement &&
        (await findExecution(context, settlement, identity, options))

      if (execution) {
        return execution
      }

      throw new SettlementUncertainError(
        'The request expired, but whether it was executed is unknown',
        { clientId, txHash: settlement?.txHash },
      )
    }

    if (!isOver) {
      await sleep(POLL_INTERVAL_MS, options.signal)
    }
  }
}

/**
 * Trades against the quotes of market makers with one signature. The server
 * collects the quotes, sends the transaction and pays its fee. Resolves with the
 * fills once it was executed.
 *
 * Whether a request was executed can stay unknown, which is a
 * `SettlementUncertainError`. Look it up by its `clientId` before trading again.
 *
 * Experimental: it can change in any release.
 *
 * @example
 * ```ts
 * const { averagePrice } = await experimental_tradeSigned(client, {
 *   marketId: '0x...',
 *   direction: 'long',
 *   quantity: '10',
 *   margin: '50',
 *   worstPrice: '25.5',
 * })
 * ```
 *
 * @throws {@link TradeSignedError}
 */
export const experimental_tradeSigned = async (
  context: SigningClientContext,
  request: TradeSignedRequest,
  options: TradeSignedOptions = {},
): Promise<RfqTradeResult> => {
  const {
    margin = '0',
    reduceOnly: _reduceOnly,
    unfilledAction: _unfilledAction,
    minFillQuantity,
    ...order
  } = validateInput(createRequestSchema(), request)
  const { clientId = createUuid(), ...limits } = validateInput(
    createOptionsSchema(),
    options,
  )
  const { signal, config, headers, timeout, signWith } = options
  const requestOptions: RfqRequestOptions = { signal, config, headers, timeout }
  const { network } = context[CLIENT_INTERNAL]

  throwIfAborted(signal)
  resolveContract(network, 'rfq', options)

  const [gateway, taker] = await Promise.all([
    fetchConfig(context, requestOptions),
    resolveSignerAddress(context, 'signer', signal),
  ])
  const lifetimeMs = Math.floor(
    limits.expiresInMs === undefined
      ? Math.min(DEFAULT_LIFETIME_MS, gateway.maxLifetimeMs)
      : atMost('expiresInMs', limits.expiresInMs, gateway.maxLifetimeMs),
  )
  const quotesWaitMs = Math.floor(
    limits.quotesWaitMs === undefined
      ? Math.min(DEFAULT_QUOTES_WAIT_MS, gateway.maxQuotesWaitMs, lifetimeMs)
      : atMost('quotesWaitMs', limits.quotesWaitMs, gateway.maxQuotesWaitMs),
  )
  const signer = await resolveOffchainSigner(
    context,
    { taker, feature: 'signedTrade', until: Date.now() + lifetimeMs },
    { ...requestOptions, signWith },
  )
  const { evmChainId } = signer

  if (!gateway.evmChainIds.includes(evmChainId)) {
    throw invalid(
      'signer',
      `Signatures for the chain ${evmChainId} are not accepted, only for ` +
        gateway.evmChainIds.join(', '),
    )
  }

  const createdAt = Date.now()
  const deadline = createdAt + lifetimeMs
  const signedRequest: SignedRfqRequest = {
    ...order,
    taker,
    margin,
    createdAtMs: BigInt(createdAt),
    deadlineMs: BigInt(deadline),
    allowedRelayer: gateway.allowedRelayer,
    minFillQuantity: minFillQuantity ?? order.quantity,
    requestId: globalThis.crypto.getRandomValues(
      new Uint8Array(REQUEST_ID_BYTES),
    ),
  }
  const { signature } = await signTypedData(
    context,
    buildSignedRequestTypedData(signedRequest, {
      evmChainId,
      contract: gateway.contract,
    }),
    { signal, signWith: signer.signWith },
  )

  if (Date.now() >= deadline) {
    throw new QuotesExpiredError('The request expired before it was signed')
  }

  throwIfAborted(signal)

  try {
    const settlement = await submit(
      context,
      { clientId, signature, evmChainId, quotesWaitMs, request: signedRequest },
      requestOptions,
    )

    return await resolveSettlement(
      context,
      settlement,
      {
        taker,
        clientId,
        deadline,
        contract: gateway.contract,
        requestId: bytesToHex(signedRequest.requestId),
      },
      requestOptions,
    )
  } catch (error) {
    if (
      error instanceof TransportError ||
      error instanceof ValidationError ||
      error instanceof UnexpectedResponseError
    ) {
      throw new SettlementUncertainError(
        `Whether the request was executed is unknown: ${error.message}`,
        { clientId, cause: error },
      )
    }

    throw error
  }
}
