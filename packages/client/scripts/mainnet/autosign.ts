import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { mainnet, createClient } from '@injectivelabs/client'
import { autosign, memoryVault } from '@injectivelabs/client/autosign'
import { ethToInjective, getSubaccountId } from '@injectivelabs/client/encoding'

const MAX_DEPOSIT = 25
const WITHDRAWAL_MS = 60_000
const EMPTY_READS = 10
const SESSION_MSGS = [
  'MsgCreateDerivativeLimitOrder',
  'MsgCreateDerivativeMarketOrder',
  'MsgCancelDerivativeOrder',
  'MsgIncreasePositionMargin',
  'MsgWithdraw',
]

const {
  PRIVATE_KEY,
  DEPOSIT = '10',
  SUBACCOUNT = '77',
  MARKET = 'INJ/USDC PERP',
} = process.env

assert(PRIVATE_KEY, 'Set PRIVATE_KEY')
assert(
  Number(DEPOSIT) > 0 && Number(DEPOSIT) <= MAX_DEPOSIT,
  `DEPOSIT has to be at most ${MAX_DEPOSIT}`,
)
assert(Number(SUBACCOUNT) > 0, 'Subaccount 0 is the bank balance of the wallet')

const signer = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
const client = createClient({ signer, network: mainnet }).extend(
  autosign({
    vault: memoryVault(),
    product: 'injective-client-mainnet-run',
    grantDurationSeconds: 3_600n,
    renewThresholdSeconds: 60n,
    onIneligible: 'throw',
    feeMode: { type: 'feeGrant' },
    grants: SESSION_MSGS.map((name) => ({
      authorization: {
        type: 'generic',
        msgTypeUrl: `/injective.exchange.v2.${name}`,
      },
    })),
  }),
)

const address = ethToInjective(await signer.getAddress())
const subaccountId = getSubaccountId(address, Number(SUBACCOUNT))
const market = (await client.derivatives.fetchMarkets()).find(
  ({ ticker }) => ticker === MARKET,
)

assert(market, `There is no active market ${MARKET}`)

const { marketId, quoteDenom } = market
const scope = { marketId, subaccountId }

const listOrders = async () =>
  (await client.derivatives.listOrders(scope).firstPage()).items

const findPosition = async () =>
  (await client.derivatives.listPositions(scope).firstPage()).items.find(
    ({ quantity }) => Number(quantity) > 0,
  )

/** In base units. Less than one of them can't be withdrawn, so it is left out. */
const fetchBalances = async () => {
  const balances = await client.portfolio.fetchSubaccountBalances({
    subaccountId,
  })

  return balances
    .map(({ denom, deposit }) => ({
      denom,
      total: BigInt(deposit.totalBalance.split('.')[0] || 0),
      available: BigInt(deposit.availableBalance.split('.')[0] || 0),
    }))
    .filter(({ total, available }) => total > 0n || available > 0n)
}

const collect = async <T>(
  pages: AsyncIterable<{ readonly items: readonly T[] }>,
): Promise<T[]> => {
  const all: T[] = []

  for await (const { items } of pages) {
    all.push(...items)
  }

  return all
}

const describeContents = async (): Promise<string[]> => {
  const [spotOrders, derivativeOrders, positions, balances] = await Promise.all(
    [
      collect(client.spot.listOrders({ subaccountId })),
      collect(client.derivatives.listOrders({ subaccountId })),
      collect(client.derivatives.listPositions({ subaccountId })),
      fetchBalances(),
    ],
  )

  return [
    ...[...spotOrders, ...derivativeOrders].map(
      ({ orderHash, marketId: id }) => `the order ${orderHash} in ${id}`,
    ),
    ...positions
      .filter((open) => Number(open.quantity) > 0)
      .map((open) => `a position of ${open.quantity} in ${open.marketId}`),
    ...balances.map(
      ({ denom, total, available }) =>
        `${total} base units of ${denom}, ${available} of them available`,
    ),
  ]
}

const waitFor = async <T>(
  what: string,
  read: () => Promise<T | undefined | false>,
): Promise<T> => {
  for (let attempts = 30; attempts > 0; attempts--) {
    const value = await read()

    if (value) {
      return value
    }

    await sleep(1_000)
  }

  throw new Error(`Gave up waiting for ${what}`)
}

const send = async <T extends object | undefined>(
  description: string,
  run: () => Promise<T>,
): Promise<T> => {
  console.log(`→ ${description}`)

  const result = await run()

  if (!result) {
    console.log('  nothing to send')
  } else if ('txHash' in result) {
    console.log(`  included: ${result.txHash}`)
  }

  return result
}

const fetchPrices = async () => {
  const { buys, sells } = await client.derivatives.fetchOrderbook({
    marketId,
    depth: 1,
  })

  assert(buys[0] && sells[0], 'The order book is empty')

  return { bid: Number(buys[0].price), ask: Number(sells[0].price) }
}

const { ask } = await fetchPrices()
const notional = Math.max(Number(market.minNotional) * 2, 1)
const step = Number(market.minQuantityTickSize)
const quantity = String(
  Number((Math.ceil(notional / ask / step) * step).toPrecision(12)),
)
const margin = String(Number(((Number(quantity) * ask) / 2).toFixed(2)))
const extraMargin = '0.5'

assert(
  Number(margin) * 1.2 + Number(extraMargin) < Number(DEPOSIT),
  `${MARKET} needs a bigger DEPOSIT, about ${margin} for the margin alone`,
)

console.log(`MAINNET, wallet ${address}, subaccount ${subaccountId}

The wallet signs:
  1. a text for the session key, and ${SESSION_MSGS.length} grants to it for an hour, together
     with a deposit of ${DEPOSIT} ${quoteDenom}
The session signs, and a fee grant pays:
  2. a post-only order for ${quantity} ${MARKET}, 20 % below the market
  3. its cancellation
  4. a market order for ${quantity} ${MARKET}, with ${margin} of margin
  5. ${extraMargin} more margin for that position
  6. closing it, and withdrawing everything from the subaccount
The wallet signs:
  7. revoking the grants
`)

const contents = await describeContents()

assert(
  contents.length === 0,
  `The subaccount is not empty. Choose another SUBACCOUNT, or clean it up first:
${contents.join('\n')}`,
)

if (!process.argv.includes('--send')) {
  console.log('Nothing was signed or sent. Add --send to run it.')
  process.exit()
}

type Options = { readonly signWith: 'session' | 'wallet' }

const SESSION: Options = { signWith: 'session' }

const cancelOrders = async (options: Options) => {
  for (const { orderHash } of await listOrders()) {
    await send(`cancel the order ${orderHash}`, () =>
      client.derivatives.cancelOrder({ ...scope, orderHash }, options),
    )
  }
}

const closePosition = async (options: Options) => {
  const open = await findPosition()

  if (!open) {
    return
  }

  assert(open.direction === 'long', 'This run only opens long positions')

  const { bid } = await fetchPrices()

  await send(`close the position of ${open.quantity}`, () =>
    client.derivatives.placeMarketOrder(
      {
        ...scope,
        orderType: 'sell',
        reduceOnly: true,
        quantity: open.quantity,
        price: String(bid * 0.95),
      },
      options,
    ),
  )
  await waitFor('the position to close', async () => !(await findPosition()))
}

/**
 * Until the subaccount stays empty: what an order or a position held may arrive
 * a moment after it is closed.
 */
const withdrawAll = async (options: Options) => {
  const deadline = Date.now() + WITHDRAWAL_MS
  const withdrawn = new Map<string, bigint>()

  for (let emptyReads = 0; emptyReads < EMPTY_READS;) {
    const balances = await fetchBalances()
    // The indexer may still show what was withdrawn already.
    const ready = balances.find(
      ({ denom, available }) =>
        available > 0n && withdrawn.get(denom) !== available,
    )

    emptyReads = balances.length === 0 ? emptyReads + 1 : 0

    if (balances.length === 0) {
      withdrawn.clear()
    } else if (Date.now() >= deadline) {
      const left = balances.map(({ denom, total }) => `${total} ${denom}`)

      throw new Error(
        `Still in the subaccount ${subaccountId} of ${address}: ${left.join(', ')}`,
      )
    }

    if (ready) {
      const { denom, available: amount } = ready

      await send(`withdraw ${amount} base units of ${denom}`, () =>
        client.portfolio.withdraw({ subaccountId, amount, denom }, options),
      )
      withdrawn.set(denom, amount)
    }

    await sleep(1_000)
  }
}

const run = async () => {
  const { sessionAddress } = await send('set up the session and deposit', () =>
    client.autosign.setup({
      msgs: async () => [
        await client.portfolio.prepareDeposit({
          subaccountId,
          amount: DEPOSIT,
          denom: quoteDenom,
        }),
      ],
    }),
  )

  console.log(`  session ${sessionAddress}`)
  await waitFor('the deposit', async () => (await fetchBalances()).length > 0)

  const session = await client.autosign.getSessionSigner()

  assert.equal(session.address, sessionAddress)

  await client.autosign.warmUp()

  const { ask: price } = await fetchPrices()

  await send(`place an order for ${quantity}, 20 % below the market`, () =>
    client.derivatives.placeLimitOrder({
      ...scope,
      margin,
      quantity,
      orderType: 'buyPostOnly',
      price: String(price * 0.8),
    }),
  )
  await waitFor('the order', async () => (await listOrders()).length > 0)
  await cancelOrders(SESSION)
  await waitFor(
    'the cancellation',
    async () => (await listOrders()).length === 0,
  )

  await send(`open a position of ${quantity}`, () =>
    client.derivatives.placeMarketOrder({
      ...scope,
      margin,
      quantity,
      orderType: 'buy',
      price: String(price * 1.05),
    }),
  )
  await waitFor('the position', findPosition)
  await send(`add ${extraMargin} of margin`, () =>
    client.derivatives.increaseMargin({ ...scope, amount: extraMargin }),
  )
}

let hasFailed = false

const attempt = async (step: () => Promise<unknown>): Promise<boolean> => {
  try {
    await step()

    return true
  } catch (error) {
    console.error(error)
    hasFailed = true

    return false
  }
}

const emptySubaccount = async (options: Options): Promise<boolean> => {
  // What was sent last may not be known to the indexer yet.
  await sleep(5_000)

  const results = [
    await attempt(() => cancelOrders(options)),
    await attempt(() => closePosition(options)),
    await attempt(() => withdrawAll(options)),
  ]

  return results.every(Boolean)
}

await attempt(run)
console.log('Cleaning up')

if (!(await emptySubaccount(SESSION))) {
  console.log('The session could not, so the wallet does it')
  await emptySubaccount({ signWith: 'wallet' })
}

await attempt(async () => {
  if (await client.autosign.getSessionAddress()) {
    await send('revoke the grants', () => client.autosign.revoke())
  }
})
await attempt(() => client.autosign.clearLocalKey())
await attempt(async () => {
  const left = await describeContents()

  assert(
    left.length === 0,
    `Left in the subaccount ${subaccountId} of ${address}:\n${left.join('\n')}`,
  )
})

if (hasFailed) {
  console.error(
    `Failed. Check the subaccount ${subaccountId} of ${address} and its grants.`,
  )
  process.exit(1)
}

console.log('Done, and nothing is left open')
