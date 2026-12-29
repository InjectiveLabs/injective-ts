import { sendTransaction } from 'viem/actions'
import {
  http,
  isHex,
  BaseError,
  numberToHex,
  createClient,
  SwitchChainError,
  InvalidParamsRpcError,
  UserRejectedRequestError,
  UnauthorizedProviderError,
  UnsupportedProviderMethodError,
} from 'viem'
import { invalid } from '../errors/index.js'
import { toSignerError } from '../accounts/errors.js'
import type {
  Hex,
  Chain,
  Client,
  Transport,
  LocalAccount,
  TypedDataDefinition,
  SendTransactionParameters,
} from 'viem'

const USER_REJECTED_CODE = 4001

export type AccountProviderListener = (value: any) => void

/** An EIP-1193 provider. It emits `chainChanged`. */
export type AccountProvider = {
  request(args: { method: string; params?: any }): Promise<any>
  on(event: string, listener: AccountProviderListener): void
  removeListener(event: string, listener: AccountProviderListener): void
}

export type CreateAccountProviderOptions = {
  readonly account: LocalAccount
  /** The provider only switches to one of these. */
  readonly chains: readonly Chain[]
  /** By chain id. Defaults to the RPC of the chain. */
  readonly transports?: Record<number, Transport>
  /** Defaults to the first chain. */
  readonly chainId?: number
}

export const createAccountClient = ({
  chain,
  account,
  transports,
}: {
  readonly chain: Chain
  readonly account: LocalAccount
  readonly transports?: Record<number, Transport>
}): Client<Transport, Chain, LocalAccount> =>
  createClient({
    chain,
    account,
    transport: transports?.[chain.id] ?? http(),
  })

const parseParams = <T>(parse: () => T): T => {
  try {
    return parse()
  } catch (error) {
    throw error instanceof BaseError
      ? error
      : new InvalidParamsRpcError(error as Error)
  }
}

const toOptionalBigInt = (value: any): bigint | undefined =>
  value === undefined || value === null ? undefined : BigInt(value)

/** Leaves out the type, which viem infers from the fees. */
const parseTransaction = (transaction: any, chainId: number) => {
  const requestedChainId = toOptionalBigInt(transaction.chainId)

  if (requestedChainId !== undefined && requestedChainId !== BigInt(chainId)) {
    throw new Error(
      `The transaction is for the chain ${requestedChainId}, not ${chainId}`,
    )
  }

  const { to, nonce, accessList } = transaction
  const fields = {
    to,
    accessList,
    data: transaction.data ?? transaction.input,
    value: toOptionalBigInt(transaction.value),
    gas: toOptionalBigInt(transaction.gas ?? transaction.gasLimit),
    gasPrice: toOptionalBigInt(transaction.gasPrice),
    maxFeePerGas: toOptionalBigInt(transaction.maxFeePerGas),
    maxPriorityFeePerGas: toOptionalBigInt(transaction.maxPriorityFeePerGas),
    nonce: nonce === undefined || nonce === null ? undefined : Number(nonce),
  }

  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  )
}

const isRejection = (error: unknown): boolean =>
  (error as { code?: unknown } | undefined)?.code === USER_REJECTED_CODE

/** Libraries recognize a rejection by the code of EIP-1193 only. */
const toProviderError = (error: unknown): unknown => {
  const rejection =
    error instanceof BaseError
      ? error.walk(isRejection)
      : isRejection(error) && error

  return rejection
    ? new UserRejectedRequestError(toSignerError(rejection))
    : error
}

/**
 * Makes an EIP-1193 provider of a viem account, for libraries that only take
 * one. The account signs, and everything else goes to the RPC of the chain.
 *
 * @example
 * ```ts
 * const provider = createAccountProvider({ account, chains: [injective] })
 * const accounts = await provider.request({ method: 'eth_accounts' })
 * ```
 *
 * @throws `ValidationError` when there is no chain, or `chainId` is not one of
 * them.
 */
export const createAccountProvider = ({
  chains,
  account,
  transports,
  chainId = chains[0]?.id,
}: CreateAccountProviderOptions): AccountProvider => {
  const findChain = (id: number): Chain | undefined =>
    chains.find((it) => it.id === id)
  const initialChain = chainId === undefined ? undefined : findChain(chainId)

  if (!initialChain) {
    throw invalid('chainId', `The chain ${chainId} is not one of the chains`)
  }

  let chain = initialChain
  const listeners = new Map<string, Set<AccountProviderListener>>()

  const assertAddress = (address: unknown): void => {
    if (String(address).toLowerCase() !== account.address.toLowerCase()) {
      throw new UnauthorizedProviderError(
        new Error(`The account ${address} is not connected`),
      )
    }
  }

  const switchChain = (id: unknown): null => {
    const next = findChain(parseParams(() => Number(BigInt(id as string))))

    if (!next) {
      throw new SwitchChainError(new Error(`The chain ${id} is not configured`))
    }

    if (next !== chain) {
      chain = next
      listeners
        .get('chainChanged')
        ?.forEach((listener) => listener(numberToHex(next.id)))
    }

    return null
  }

  const send = async (transaction: any): Promise<Hex> => {
    if (transaction?.from !== undefined) {
      assertAddress(transaction.from)
    }

    const target = chain
    const request = parseParams(() => parseTransaction(transaction, target.id))

    return sendTransaction(
      createAccountClient({ account, transports, chain: target }),
      { ...request, account, chain: target } as SendTransactionParameters,
    )
  }

  const answer = async (method: string, params: any): Promise<unknown> => {
    switch (method) {
      case 'eth_accounts':
      case 'eth_requestAccounts':
        return [account.address]
      case 'eth_chainId':
        return numberToHex(chain.id)
      case 'net_version':
        return String(chain.id)
      case 'wallet_addEthereumChain':
      case 'wallet_switchEthereumChain':
        return switchChain(params?.[0]?.chainId)
      case 'personal_sign': {
        const [message, address] = params ?? []

        assertAddress(address)

        return account.signMessage({
          message: isHex(message) ? { raw: message } : String(message),
        })
      }
      case 'eth_signTypedData_v4': {
        const [address, typedData] = params ?? []

        assertAddress(address)

        return account.signTypedData(
          parseParams((): TypedDataDefinition =>
            typeof typedData === 'string' ? JSON.parse(typedData) : typedData,
          ),
        )
      }
      case 'eth_sendTransaction':
        return send(params?.[0])
    }

    if (/^(?:wallet_|eth_sign)/.test(method)) {
      throw new UnsupportedProviderMethodError(
        new Error(`${method} is not supported`),
      )
    }

    return createAccountClient({ chain, account, transports }).request({
      method,
      params,
    } as any)
  }

  return {
    request: async ({ method, params }) => {
      try {
        return await answer(method, params)
      } catch (error) {
        throw toProviderError(error)
      }
    },
    on: (event, listener) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener))
    },
    removeListener: (event, listener) => {
      listeners.get(event)?.delete(listener)
    },
  }
}
