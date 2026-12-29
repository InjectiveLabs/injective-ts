import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { mainnet, createClient } from '@injectivelabs/client'
import { autosign, memoryVault } from '@injectivelabs/client/autosign'
import { ethToInjective, getSubaccountId } from '@injectivelabs/client/encoding'
import {
  rfq,
  parseRfqFills,
  rfqSessionGrants,
  isDefinitelyNotExecuted,
} from '@injectivelabs/client/rfq'
import type { RfqOrder, RfqQuote } from '@injectivelabs/client/rfq'

const MAX_DEPOSIT = 25
const MIN_NOTIONAL = 10
const SLIPPAGE = 0.01
const MAX_QUOTES = 3
const QUOTES_WAIT_MS = 1_500
const TP_SL_LIFETIME_MS = 3_600_000
const WITHDRAWAL_MS = 60_000
const EMPTY_READS = 10

const {
  PRIVATE_KEY,
  TRADE_SIGNED,
  DEPOSIT = '15',
  SUBACCOUNT = '78',
  MARKET = 'INJ/USDC PERP',
} = process.env

assert(PRIVATE_KEY, 'Set PRIVATE_KEY')
assert(
  Number(DEPOSIT) > 0 && Number(DEPOSIT) <= MAX_DEPOSIT,
  `DEPOSIT has to be at most ${MAX_DEPOSIT}`,
)
assert(Number(SUBACCOUNT) > 0, 'Subaccount 0 is the bank balance of the wallet')

const subaccountNonce = Number(SUBACCOUNT)
const signer = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
const client = createClient({ signer, network: mainnet })
  .extend(
    autosign({
      vault: memoryVault(),
      product: 'injective-client-mainnet-run',
      grantDurationSeconds: 3_600n,
      renewThresholdSeconds: 60n,
      onIneligible: 'throw',
      grants: rfqSessionGrants,
      feeMode: { type: 'feeGrant', fallbackToDelegation: true },
    }),
  )
  .extend(rfq())

const address = ethToInjective(await signer.getAddress())
const subaccountId = getSubaccountId(address, subaccountNonce)
const market = (await client.derivatives.fetchMarkets()).find(
  ({ ticker }) => ticker === MARKET,
)

assert(market, `There is no active market ${MARKET}`)

const { marketId, quoteDenom } = market
const scope = { marketId, subaccountId }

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

const listPendingTpSl = () =>
  collect(client.rfq.listTpSl({ marketId, trader: address, status: 'pending' }))

const describeContents = async (): Promise<string[]> => {
  const [spotOrders, derivativeOrders, positions, balances, tpSl] =
    await Promise.all([
      collect(client.spot.listOrders({ subaccountId })),
      collect(client.derivatives.listOrders({ subaccountId })),
      collect(client.derivatives.listPositions({ subaccountId })),
      fetchBalances(),
      listPendingTpSl(),
    ])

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
    ...tpSl.map(
      ({ side, rfqId }) =>
        `the ${side} ${rfqId} in ${marketId}, maybe of another subaccount`,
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

const priceTick = Number(market.minPriceTickSize)

const toPrice = (value: number): string =>
  String(Number((Math.round(value / priceTick) * priceTick).toPrecision(12)))

const { ask } = await fetchPrices()
const notional = Math.max(Number(market.minNotional) * 2, MIN_NOTIONAL)
const step = Number(market.minQuantityTickSize)
const quantity = String(
  Number((Math.ceil(notional / ask / step) * step).toPrecision(12)),
)
const margin = String(Number(((Number(quantity) * ask) / 2).toFixed(2)))

assert(
  Number(margin) * 1.5 < Number(DEPOSIT),
  `${MARKET} needs a bigger DEPOSIT, about ${margin} for the margin alone`,
)

console.log(`MAINNET, wallet ${address}, subaccount ${subaccountId}

The wallet signs:
  1. a text for the session key, and in one transaction: the grants to the
     session for an hour, those to the RFQ contract and the session's right to
     sign for the wallet, if they are missing, and a deposit of ${DEPOSIT} ${quoteDenom}
The session signs:
  2. a trade through the server: ${quantity} ${MARKET} long, with ${margin} of margin
  3. a take-profit and stop-loss for it, another pair in their place, and the
     cancellation of both
  4. a trade against quotes that this run picks, to close the position
The wallet signs:
  5. the steps 2 to 4 once more${
    TRADE_SIGNED === '1'
      ? '\n  6. the session signs one more trade, which the server sends'
      : ''
  }
  7. withdrawing everything from the subaccount
  8. revoking what the session may do

The grants of the wallet to the RFQ contract stay.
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
const WALLET: Options = { signWith: 'wallet' }

const createLong = async () => {
  const { ask: price } = await fetchPrices()

  return {
    margin,
    marketId,
    quantity,
    subaccountNonce,
    direction: 'long',
    worstPrice: toPrice(price * (1 + SLIPPAGE)),
  } as const
}

const openPosition = async (options: Options) => {
  const order = await createLong()
  const { filledQuantity, averagePrice } = await send(
    `trade ${quantity} through the server, signed by the ${options.signWith}`,
    () => client.rfq.trade(order, options),
  )

  console.log(`  filled ${filledQuantity} at ${averagePrice}`)
  assert(Number(filledQuantity) > 0, 'Nothing was filled')

  return waitFor('the position', findPosition)
}

const protect = async (size: string, options: Options) => {
  const { bid } = await fetchPrices()

  for (const [what, distance] of [
    ['set', 0.3],
    ['replace', 0.4],
  ] as const) {
    const createSide = (triggerPrice: number) => ({
      minFillQuantity: market.minQuantityTickSize,
      triggerPrice: toPrice(triggerPrice),
      worstPrice: toPrice(triggerPrice * 0.95),
    })

    await send(
      `${what} the take-profit and stop-loss, signed by the ${options.signWith}`,
      () =>
        client.rfq.setTpSl(
          {
            marketId,
            quantity: size,
            subaccountNonce,
            positionDirection: 'long',
            expiresInMs: TP_SL_LIFETIME_MS,
            stopLoss: createSide(bid * (1 - distance)),
            takeProfit: createSide(bid * (1 + distance)),
          },
          options,
        ),
    )
    await waitFor(
      'both orders',
      async () => (await listPendingTpSl()).length === 2,
    )
  }
}

const cancelTpSl = async (options: Options) => {
  if ((await listPendingTpSl()).length === 0) {
    return
  }

  await send(
    `cancel the take-profit and stop-loss, signed by the ${options.signWith}`,
    () => client.rfq.cancelTpSl({ marketId, subaccountNonce }, options),
  )
  await waitFor(
    'the cancellation',
    async () => (await listPendingTpSl()).length === 0,
  )
}

const pickQuotes = async (
  quotes: AsyncIterable<RfqQuote> & { close(): void },
): Promise<RfqQuote[]> => {
  const collected: RfqQuote[] = []
  const timer = setTimeout(() => quotes.close(), QUOTES_WAIT_MS)

  for await (const quote of quotes) {
    collected.push(quote)
  }

  clearTimeout(timer)

  return collected
    .sort((a, b) => Number(b.price) - Number(a.price))
    .slice(0, MAX_QUOTES)
}

const closeWithQuotes = async (size: string, options: Options) => {
  const { bid } = await fetchPrices()
  const order: RfqOrder = {
    marketId,
    quantity: size,
    subaccountNonce,
    reduceOnly: true,
    direction: 'short',
    worstPrice: toPrice(bid * (1 - SLIPPAGE)),
  }
  const stream = await client.rfq.openQuoteStream()

  try {
    const { rfqId, quotes } = await stream.requestQuotes(order)
    const picked = await pickQuotes(quotes)

    assert(picked.length > 0, 'There were no quotes')

    const msg = await client.rfq.prepareAcceptQuotes({
      rfqId,
      order,
      quotes: picked,
    })
    const receipt = await send(
      `close ${size} against ${picked.length} quotes, signed by the ${options.signWith}`,
      () =>
        client.tx.send(msg, {
          ...options,
          timeoutBlocks: 30,
          gas: { limit: 3_000_000n },
        }),
    )
    const [execution] = parseRfqFills(receipt)

    console.log(
      `  filled ${execution?.filledQuantity} at ${execution?.averagePrice}`,
    )
  } finally {
    await stream.close()
  }

  await waitFor('the position to close', async () => !(await findPosition()))
}

const closePosition = async () => {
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
      WALLET,
    ),
  )
  await waitFor('the position to close', async () => !(await findPosition()))
}

/**
 * Until the subaccount stays empty: what an order or a position held may arrive
 * a moment after it is closed.
 */
const withdrawAll = async () => {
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
        client.portfolio.withdraw({ subaccountId, amount, denom }, WALLET),
      )
      withdrawn.set(denom, amount)
    }

    await sleep(1_000)
  }
}

const tradeSigned = async () => {
  try {
    const { filledQuantity } = await send(
      'trade with one signature of the session (experimental)',
      async () =>
        client.rfq.experimental_tradeSigned(await createLong(), SESSION),
    )

    console.log(`  filled ${filledQuantity}`)
  } catch (error) {
    console.error(
      `  failed, certainly not executed: ${isDefinitelyNotExecuted(error)}`,
      error,
    )
  }
}

let sessionAddress: string | undefined

const run = async () => {
  const setup = await send('set up everything and deposit', () =>
    client.autosign.setup({
      msgs: async (session) => [
        ...(await client.rfq.prepareSetup({
          sessionAddress: session.sessionAddress,
          features: ['trade', 'tpSl', 'signedTrade', 'otherSubaccounts'],
        })),
        await client.portfolio.prepareDeposit({
          subaccountId,
          amount: DEPOSIT,
          denom: quoteDenom,
        }),
      ],
    }),
  )

  sessionAddress = setup.sessionAddress
  console.log(`  session ${sessionAddress}`)
  await waitFor('the deposit', async () => (await fetchBalances()).length > 0)

  for (const options of [SESSION, WALLET]) {
    const position = await openPosition(options)

    await protect(position.quantity, options)
    await cancelTpSl(options)
    await closeWithQuotes(position.quantity, options)
  }

  if (TRADE_SIGNED === '1') {
    await tradeSigned()
  }
}

let hasFailed = false

const attempt = async (step: () => Promise<unknown>): Promise<void> => {
  try {
    await step()
  } catch (error) {
    console.error(error)
    hasFailed = true
  }
}

await attempt(run)
console.log('Cleaning up')
// What was sent last may not be known to the indexer yet.
await sleep(5_000)
await attempt(() => cancelTpSl(WALLET))
await attempt(closePosition)
await attempt(withdrawAll)
await attempt(async () => {
  const delegate = sessionAddress ?? (await client.autosign.getSessionAddress())

  if (!delegate) {
    return
  }

  await send('revoke what the session may do and sign for the wallet', () =>
    client.autosign.revoke(
      { sessionAddress: delegate },
      { msgs: (session) => client.rfq.prepareRevoke(session) },
    ),
  )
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
