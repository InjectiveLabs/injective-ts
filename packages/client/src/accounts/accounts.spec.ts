import { it, expect, describe } from 'vitest'
import { fromViem } from '@injectivelabs/client/viem'
import { recoverMessageAddress, recoverTypedDataAddress } from 'viem'
import {
  createClient,
  ValidationError,
  UserRejectedError,
  AccountMismatchError,
} from '@injectivelabs/client'
import {
  privyToAccount,
  derivationPaths,
  ledgerToAccount,
  trezorToAccount,
  readLedgerAccounts,
  readTrezorAccounts,
} from '@injectivelabs/client/accounts'
import { catchError } from '../actions/testing.js'
import { encodeTransfer } from '../client/testing.js'
import { PRIMARY, createNode } from '../client/fakeNode.js'
import {
  PATH,
  STORED,
  OTHER_KEY,
  createPrivy,
  createLedger,
  createTrezor,
  VIEM_ACCOUNT,
  OTHER_ACCOUNT,
  LEDGER_REJECTION,
} from './testing.js'
import type { LocalAccount, TransactionSerializable } from 'viem'

const TRANSFER = encodeTransfer({
  from: PRIMARY,
  to: 'inj1rfjz7r3u8t65teavh5utquj3kwvsj983f4596g',
})
const PERMIT = {
  primaryType: 'Permit',
  domain: {
    name: 'USD Coin',
    version: '2',
    chainId: 42161,
    verifyingContract: OTHER_ACCOUNT.address,
  },
  types: {
    Permit: [
      { name: 'owner', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'tags', type: 'Tag[]' },
    ],
    Tag: [{ name: 'name', type: 'string' }],
  },
  message: {
    value: 2n ** 200n,
    owner: VIEM_ACCOUNT.address,
    tags: [{ name: 'a' }, { name: 'b' }],
  },
} as const
const LEGACY: TransactionSerializable = {
  nonce: 0,
  gas: 21_000n,
  type: 'legacy',
  chainId: 1776,
  value: 10n ** 18n,
  gasPrice: 160_000_000n,
  to: OTHER_ACCOUNT.address,
}
const EIP1559: TransactionSerializable = {
  nonce: 3,
  chainId: 1776,
  gas: 100_000n,
  type: 'eip1559',
  data: '0xa9059cbb',
  maxPriorityFeePerGas: 1n,
  maxFeePerGas: 160_000_000n,
  to: OTHER_ACCOUNT.address,
}

const BLIND = { typedDataError: { errorCode: '6a80', message: 'Invalid data' } }
const REFUSED_DOMAIN = { typedDataError: new Error('Invalid domain') }

const WALLETS: [string, () => { account: LocalAccount; prompts: string[] }][] =
  [
    ['a Ledger', () => ledger()],
    ['a Ledger that can not show typed data', () => ledger(BLIND)],
    ['a Trezor', () => trezor()],
    ['a Trezor Model One', () => trezor({ signsHashes: true })],
    ['Privy', () => privy()],
    ['Privy, when it refuses the domain', () => privy(REFUSED_DOMAIN)],
  ]

const ledger = (options?: Parameters<typeof createLedger>[0]) => {
  const { prompts, getSession } = createLedger(options)

  return { prompts, account: ledgerToAccount(STORED, getSession) }
}

const trezor = (options?: Parameters<typeof createTrezor>[0]) => {
  const { prompts, connect } = createTrezor(options)

  return { prompts, account: trezorToAccount(STORED, connect) }
}

const privy = (options?: Parameters<typeof createPrivy>[0]) => {
  const { prompts, getProvider } = createPrivy(options)

  return { prompts, account: privyToAccount(STORED, getProvider) }
}

describe.each(WALLETS)('%s', (_, createWallet) => {
  it.each(['v1', 'v2'] as const)(
    'signs transactions of Injective with EIP-712 %s',
    async (eip712Version) => {
      const node = createNode()
      const { account } = createWallet()
      const client = createClient({
        ...node.options,
        signer: fromViem(account, { eip712Version }),
      })

      await client.tx.send(TRANSFER)
      await client.tx.send(TRANSFER)

      expect(node.accepted.map(({ signedBy }) => signedBy)).toEqual([
        PRIMARY,
        PRIMARY,
      ])
    },
  )

  it('signs typed data of other chains', async () => {
    const signature = await createWallet().account.signTypedData(PERMIT)

    expect(await recoverTypedDataAddress({ ...PERMIT, signature })).toBe(
      VIEM_ACCOUNT.address,
    )
  })
})

describe.each([
  ['a Ledger', ledger],
  ['a Trezor', trezor],
  ['Privy', privy],
])('%s', (_, createWallet) => {
  it('signs messages', async () => {
    const { account } = createWallet()

    for (const message of [
      'Größe 😀',
      '0x6869',
      { raw: '0x00ff80' },
      { raw: new Uint8Array([0, 255, 128]) },
    ] as const) {
      const signature = await account.signMessage({ message })

      expect(await recoverMessageAddress({ message, signature })).toBe(
        VIEM_ACCOUNT.address,
      )
    }
  })

  it.each([
    ['legacy', LEGACY],
    ['EIP-1559', EIP1559],
  ])('signs %s transactions of an EVM chain', async (_type, transaction) => {
    const { account } = createWallet()

    expect(await account.signTransaction(transaction)).toBe(
      await VIEM_ACCOUNT.signTransaction(transaction),
    )
  })
})

describe.each([
  ['a Ledger', ledger, LEDGER_REJECTION],
  ['a Ledger, outside of its app', ledger, { _tag: 'RefusedByUserDAError' }],
  [
    'a Ledger, in a nested error',
    ledger,
    { _tag: 'UnknownDeviceExchangeError', originalError: LEDGER_REJECTION },
  ],
  [
    'a Trezor',
    trezor,
    { message: 'Canceled', code: 'Failure_ActionCancelled' },
  ],
  [
    'a Trezor, by closing its window',
    trezor,
    { message: 'Popup closed', code: 'Method_Interrupted' },
  ],
  ['Privy', privy, Object.assign(new Error('Nope'), { code: 4001 })],
])('a rejection on %s', (_, createWallet, error) => {
  it('is never followed by another prompt', async () => {
    const { account, prompts } = createWallet({ error } as any)

    for (const request of [
      () => account.signTypedData(PERMIT),
      () => account.signMessage({ message: 'Hi' }),
      () => account.signTransaction(EIP1559),
    ]) {
      const rejection = await catchError(request)

      expect(rejection).toBeInstanceOf(UserRejectedError)
      expect(rejection).toMatchObject({ code: 4001, cause: error })
    }

    expect(prompts).toHaveLength(3)
  })
})

it.each([
  ['Ledger', () => ledger({ key: OTHER_KEY })],
  ['Trezor', () => trezor({ key: OTHER_KEY })],
  ['wallet of Privy', () => privy({ key: OTHER_KEY })],
])('refuses the signatures of another %s', async (_, createWallet) => {
  const { account } = createWallet()

  for (const request of [
    () => account.signTypedData(PERMIT),
    () => account.signMessage({ message: 'Hi' }),
    () => account.signTransaction(EIP1559),
  ]) {
    await expect(request()).rejects.toThrow(AccountMismatchError)
  }
})

describe('ledgerToAccount', () => {
  it.each([
    ['27 or 28', (yParity: number) => 27 + yParity],
    ['that of EIP-155', (yParity: number) => (1776 * 2 + 35 + yParity) % 256],
    // 256 and 255: the lowest byte of the former looks like a parity of 0.
    ['one that is ambiguous', (yParity: number) => (255 + yParity) % 256],
  ])('takes %s as v', async (_, toV) => {
    const { account } = ledger({ toV })

    for (let nonce = 0; nonce < 6; nonce++) {
      const transaction = { ...LEGACY, nonce } as TransactionSerializable

      expect(await account.signTransaction(transaction)).toBe(
        await VIEM_ACCOUNT.signTransaction(transaction),
      )
    }
  })

  it('only signs the hashes when the typed data failed', async () => {
    const clear = ledger()
    const blind = ledger(BLIND)

    await clear.account.signTypedData(PERMIT)
    await blind.account.signTypedData(PERMIT)

    expect(clear.prompts).toEqual(['typedData'])
    expect(blind.prompts).toEqual(['typedData', 'hashes'])
  })

  it('says that blind signing is disabled', async () => {
    const { account } = ledger({ ...BLIND, hashStatus: 0x6a80 })

    await expect(account.signTypedData(PERMIT)).rejects.toMatchObject({
      name: 'SignerError',
      message: expect.stringContaining('Enable blind signing'),
    })
  })

  it('reports the first failure when the hashes fail as well', async () => {
    const { account } = ledger({
      hashStatus: 0x5515,
      typedDataError: {
        _tag: 'DeviceLockedError',
        originalError: new Error('Device locked.'),
      },
    })

    await expect(account.signTypedData(PERMIT)).rejects.toMatchObject({
      name: 'SignerError',
      message: 'Device locked.',
    })
  })

  it('takes a rejection of the hashes as one', async () => {
    const { account } = ledger({ ...BLIND, hashStatus: 0x6985 })

    await expect(account.signTypedData(PERMIT)).rejects.toThrow(
      UserRejectedError,
    )
  })
})

describe('the public key', () => {
  it('spares the client the signature that reveals it', async () => {
    const { account } = ledger()
    const signer = fromViem(account)

    expect(account.publicKey).toBe(VIEM_ACCOUNT.publicKey)
    expect(await signer.getPubKey?.()).toHaveLength(33)
  })

  it('must belong to the address', () => {
    expect(() =>
      ledgerToAccount(
        { ...STORED, publicKey: OTHER_ACCOUNT.publicKey },
        createLedger().getSession,
      ),
    ).toThrow(AccountMismatchError)
  })
})

describe('listing accounts', () => {
  const OTHER_PATH = "44'/60'/2'/0/0"
  const EXPECTED = [
    {
      path: OTHER_PATH,
      address: OTHER_ACCOUNT.address,
      publicKey: OTHER_ACCOUNT.publicKey,
    },
    STORED,
  ]

  it.each([
    ['Ledger', () => readLedgerAccounts.bind(null, createLedger().session)],
    ['Trezor', () => readTrezorAccounts.bind(null, createTrezor().connect)],
  ])('returns those of a %s at the paths', async (_, createReader) => {
    const read = createReader()

    expect(await read([OTHER_PATH, `m/${PATH}`])).toEqual(EXPECTED)
    expect(await read([])).toEqual([])
    await expect(read(['44/x'])).rejects.toThrow(ValidationError)
  })

  it('fails when the user cancels it', async () => {
    const { session } = createLedger({ error: LEDGER_REJECTION })
    const { connect } = createTrezor({
      error: { message: 'Canceled', code: 'Method_Cancel' },
    })

    await expect(readLedgerAccounts(session, [PATH])).rejects.toThrow(
      UserRejectedError,
    )
    await expect(readTrezorAccounts(connect, [PATH])).rejects.toThrow(
      UserRejectedError,
    )
  })
})

describe('derivationPaths', () => {
  it('has the paths of each wallet', () => {
    expect(derivationPaths.ledgerLive(3)).toBe("44'/60'/3'/0/0")
    expect(derivationPaths.ledgerMew(3)).toBe("44'/60'/0'/3")
    expect(derivationPaths.trezorBip44(3)).toBe("44'/60'/3'/0/0")
    expect(derivationPaths.trezorBip32(3)).toBe("44'/60'/0'/0/3")
  })

  it('rejects what is not an index', () => {
    for (const index of [-1, 1.5, 2 ** 31, NaN]) {
      expect(() => derivationPaths.ledgerLive(index)).toThrow(ValidationError)
    }
  })
})

it('needs the path of a hardware wallet', () => {
  const { address } = STORED

  expect(() => ledgerToAccount({ address }, createLedger().getSession)).toThrow(
    ValidationError,
  )
  expect(() => trezorToAccount({ address }, createTrezor().connect)).toThrow(
    ValidationError,
  )
})
