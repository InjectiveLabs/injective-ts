import { privateKeyToAccount } from 'viem/accounts'
import {
  concat,
  toBytes,
  keccak256,
  numberToHex,
  hashTypedData,
  parseSignature,
  serializeTransaction,
} from 'viem'
import type { Hex } from 'viem'
import type {
  LedgerAction,
  StoredAccount,
  LedgerSession,
  Eip1193Provider,
  TrezorConnectLike,
  LedgerActionState,
  LedgerActionObserver,
} from './index.js'

export const PATH = "44'/60'/1'/0/0"
export const KEY: Hex = `0x${'01'.repeat(32)}`
export const OTHER_KEY: Hex = `0x${'02'.repeat(32)}`
export const VIEM_ACCOUNT = privateKeyToAccount(KEY)
export const OTHER_ACCOUNT = privateKeyToAccount(OTHER_KEY)
export const STORED: StoredAccount = {
  path: PATH,
  address: VIEM_ACCOUNT.address,
  publicKey: VIEM_ACCOUNT.publicKey,
}

const ENCODED_PATH = '058000002c8000003c800000010000000000000000'

export const LEDGER_REJECTION = {
  errorCode: '6985',
  _tag: 'EthAppCommandError',
  message: 'Condition not satisfied',
}

const toDevicePath = (path: string): string => path.replace(/^m\//, '')

const sign = async (key: Hex, hash: Hex) =>
  parseSignature(await privateKeyToAccount(key).sign({ hash }))

const act = <Output>(produce: () => Promise<Output>): LedgerAction<Output> => ({
  observable: {
    subscribe: async (observer: LedgerActionObserver<Output>) => {
      const next = (state: LedgerActionState<Output>) => observer.next(state)

      next({ status: 'not-started' })
      next({ status: 'pending' })

      try {
        next({ status: 'completed', output: await produce() })
      } catch (error) {
        next({ error, status: 'error' })
      }

      observer.complete()
    },
  },
})

export const createLedger = ({
  key = KEY,
  toV = (yParity) => yParity,
  error,
  hashStatus = 0x9000,
  typedDataError,
}: {
  key?: Hex
  toV?: (yParity: number) => number
  error?: unknown
  hashStatus?: number
  typedDataError?: unknown
} = {}) => {
  const prompts: string[] = []
  const prompt = async (name: string, path: string, hash: Hex) => {
    prompts.push(name)

    if (path !== PATH) {
      throw new Error(`Unexpected path: ${path}`)
    }

    if (error) {
      throw error
    }

    const { r, s, yParity } = await sign(key, hash)

    return { r, s, v: toV(yParity) }
  }

  const session: LedgerSession = {
    sessionId: 'session',
    signer: {
      getAddress: (path) =>
        act(async () => {
          if (error) {
            throw error
          }

          const { publicKey } = path === PATH ? VIEM_ACCOUNT : OTHER_ACCOUNT

          return { publicKey: publicKey.slice(2) }
        }),
      signMessage: (path, message) =>
        act(() =>
          prompt(
            'message',
            path,
            keccak256(
              concat([
                toBytes(`\x19Ethereum Signed Message:\n${message.length}`),
                message,
              ]),
            ),
          ),
        ),
      signTypedData: (path, typedData) =>
        act(async () => {
          if (typedDataError) {
            prompts.push('typedData')

            throw typedDataError
          }

          return prompt('typedData', path, hashTypedData(typedData as any))
        }),
      signTransaction: (path, transaction) =>
        act(() => prompt('transaction', path, keccak256(transaction))),
    },
    dmk: {
      sendApdu: async ({ apdu, sessionId }) => {
        const hex = Buffer.from(apdu).toString('hex')
        const header = `e00c000055${ENCODED_PATH}`

        if (sessionId !== 'session' || !hex.startsWith(header)) {
          throw new Error(`Unexpected APDU: ${hex}`)
        }

        const statusCode = toBytes(numberToHex(hashStatus))

        if (hashStatus !== 0x9000) {
          prompts.push('hashes')

          return { statusCode, data: new Uint8Array() }
        }

        const { r, s, v } = await prompt(
          'hashes',
          PATH,
          keccak256(`0x1901${hex.slice(header.length)}`),
        )

        return { statusCode, data: toBytes(concat([numberToHex(v), r, s])) }
      },
    },
  }

  return { prompts, session, getSession: async () => session }
}

const ok = <Payload>(payload: Payload) => ({ payload, success: true }) as const

export const createTrezor = ({
  key = KEY,
  error,
  signsHashes = false,
}: {
  key?: Hex
  signsHashes?: boolean
  error?: { message: string; code: string }
} = {}) => {
  const prompts: string[] = []
  const answer = async <Payload>(
    name: string,
    request: { path: string },
    produce: () => Promise<Payload>,
  ) => {
    prompts.push(name)

    if (toDevicePath(request.path) !== PATH || !request.path.startsWith('m/')) {
      throw new Error(`Unexpected path: ${request.path}`)
    }

    return error ? ({ error, success: false } as const) : ok(await produce())
  }
  const { sign: signHash } = privateKeyToAccount(key)
  const connect: TrezorConnectLike = {
    ethereumGetPublicKey: async ({ bundle }) =>
      error
        ? { error, success: false }
        : ok(
            bundle.map(({ path }) => {
              const { publicKey } =
                toDevicePath(path) === PATH ? VIEM_ACCOUNT : OTHER_ACCOUNT
              const isEven = BigInt(`0x${publicKey.slice(-2)}`) % 2n === 0n

              return {
                publicKey: `${isEven ? '02' : '03'}${publicKey.slice(4, 68)}`,
              }
            }),
          ),
    ethereumSignMessage: (request) =>
      answer('message', request, async () => ({
        signature: await privateKeyToAccount(key).signMessage({
          message: { raw: `0x${request.message}` },
        }),
      })),
    ethereumSignTypedData: (request) =>
      answer('typedData', request, async () => {
        const { data, message_hash, domain_separator_hash } = request
        const hash = signsHashes
          ? keccak256(`0x1901${domain_separator_hash}${message_hash}`)
          : hashTypedData(data as any)

        return { signature: await signHash({ hash }) }
      }),
    ethereumSignTransaction: (request) =>
      answer('transaction', request, async () => {
        const { gasLimit, ...transaction } = request.transaction as any
        const isLegacy = transaction.gasPrice !== undefined
        const { r, s, yParity } = await sign(
          key,
          keccak256(
            serializeTransaction({
              ...transaction,
              to: transaction.to ?? undefined,
              gas: BigInt(gasLimit),
              nonce: Number(transaction.nonce),
              value: BigInt(transaction.value),
              ...(isLegacy
                ? { type: 'legacy', gasPrice: BigInt(transaction.gasPrice) }
                : {
                    type: 'eip1559',
                    maxFeePerGas: BigInt(transaction.maxFeePerGas),
                    maxPriorityFeePerGas: BigInt(
                      transaction.maxPriorityFeePerGas,
                    ),
                  }),
            }),
          ),
        )
        const v = isLegacy ? transaction.chainId * 2 + 35 + yParity : yParity

        return { r, s, v: numberToHex(v) }
      }),
  }

  return { connect, prompts }
}

export const createPrivy = ({
  key = KEY,
  error,
  typedDataError,
}: { key?: Hex; error?: unknown; typedDataError?: unknown } = {}) => {
  const prompts: string[] = []
  const account = privateKeyToAccount(key)
  const provider: Eip1193Provider = {
    request: async ({ method, params }) => {
      prompts.push(method)

      if (error) {
        throw error
      }

      switch (method) {
        case 'personal_sign':
          return account.signMessage({ message: { raw: params[0] } })
        case 'secp256k1_sign':
          return account.sign({ hash: params[0] })
        case 'eth_signTypedData_v4':
          if (typedDataError) {
            throw typedDataError
          }

          return account.signTypedData(JSON.parse(params[1]))
        default:
          throw new Error(`Unexpected request: ${method}`)
      }
    },
  }

  return { prompts, provider, getProvider: async () => provider }
}
