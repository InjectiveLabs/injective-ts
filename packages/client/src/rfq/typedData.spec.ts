import { it, expect, describe } from 'vitest'
import { fromPrivateKey } from '@injectivelabs/client/local'
import {
  hexToBytes,
  bytesToHex,
  hashTypedData,
  ethToInjective,
} from '@injectivelabs/client/encoding'
import {
  buildTakerIntentTypedData,
  buildSignedRequestTypedData,
  buildStreamChallengeTypedData,
} from './typedData.js'

/*
 * None of the digests come from this package, but from what verifies them. For
 * chains 1776 and 1, commit f4c01a5bb of the indexer:
 *
 * - Intents: `NewEIP712Verifier(...).signedTakerIntentDigest` of
 *   `service/rfq/signature`, called with the fields below, a margin of `0` and
 *   the mainnet contract.
 * - Stream challenge: `service/rfq/signature/eip712_test.go`, in the test
 *   `TakerChallengeDigest_IndependentOfConfiguredChains`.
 *
 * The signed request and its signature are those of
 * `tests/unit/core/rfqSignedRequestSignature.test.ts` in the True Current app.
 */

const TAKER = 'inj17gkuet8f6pssxd8nycm3qr9d9y699rupv6397z'
const MAINNET_CONTRACT = 'inj12stwq95jet57edcu4a65r48r46s9rzrs938n8k'
const TESTNET_CONTRACT = 'inj1qw7jk82hjvf79tnjykux6zacuh9gl0z0wl3ruk'
const MARKET =
  '0x9b9980167ecc3645ff1a5517886652d94a0825e54a77d2057cbbe3ebee015963'

const INTENT = {
  taker: TAKER,
  marketId: MARKET,
  quantity: '10',
  worstPrice: '29',
  minFillQuantity: '1',
  deadlineMs: 1772366000000n,
}

describe('what the RFQ contract verifies', () => {
  it('is the digest of an intent that takes profit', () => {
    expect(
      hashTypedData(
        buildTakerIntentTypedData(
          {
            ...INTENT,
            epoch: 7n,
            cid: 'my-order',
            laneVersion: 5n,
            subaccountNonce: 3,
            direction: 'short',
            triggerKind: 'gte',
            triggerPrice: '30.5',
            rfqId: 1764590000000n,
          },
          { evmChainId: 1776, contract: MAINNET_CONTRACT },
        ),
      ),
    ).toEqual(
      hexToBytes(
        '505a1062e182149351a3a076a36cc12140d685e38db8a1c05b76c9c838ce6fd7',
      ),
    )
  })

  it('is the digest of an intent of an Ethereum wallet, without a cid', () => {
    expect(
      hashTypedData(
        buildTakerIntentTypedData(
          {
            ...INTENT,
            epoch: 0n,
            laneVersion: 0n,
            subaccountNonce: 0,
            direction: 'long',
            triggerKind: 'lte',
            triggerPrice: '20.25',
            rfqId: 1764590000001n,
          },
          { evmChainId: 1, contract: MAINNET_CONTRACT },
        ),
      ),
    ).toEqual(
      hexToBytes(
        '44abad8ad2b3d63489e71c0891ae362b7fe8c162dace41e5124aa0a7a0d42b8f',
      ),
    )
  })

  it('is the digest and the signature of a signed request', async () => {
    const signer = fromPrivateKey(
      '4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318',
      { mode: 'eip712' },
    )
    const typedData = buildSignedRequestTypedData(
      {
        margin: '1000',
        quantity: '0.5',
        cid: 'tc-abc123',
        direction: 'long',
        marketId: MARKET,
        subaccountNonce: 0,
        minFillQuantity: '0.5',
        worstPrice: '50123.45',
        createdAtMs: 1764590000000n,
        deadlineMs: 1764590010000n,
        taker: ethToInjective(await signer.getAddress()),
        allowedRelayer: 'inj1awx03zmnnlsjuvp7x8ac3lphw50p0nea6p2584',
        requestId: hexToBytes(
          '0102030405060708091011121314151617181920212223242526272829303132',
        ),
      },
      { evmChainId: 1439, contract: TESTNET_CONTRACT },
    )

    expect(bytesToHex(hashTypedData(typedData))).toBe(
      '0xc91303d6521f18cf72ee90c266761ce320f9efe44bcb1db741d3c4b3fca02af1',
    )
    expect(await signer.signTypedData(typedData)).toBe(
      '0x4baf53375e2436c840165edf02c800cc582dbf0e1dbe0f77c6a3999c18c23c936a5b681f9ed3cb0112f471a7b89a18c9415577969ff4f3e8498e9898e9a59fd91c',
    )
  })

  it('is the digest of the challenge of a stream', () => {
    const nonce = bytesToHex(Uint8Array.from({ length: 32 }, (_, i) => i))
    const digest = hexToBytes(
      '11f5d71e7cbde8af16ee0b06e4960d87ed6c02ed1fa89924287e894f3bc8479f',
    )

    for (const value of [nonce, nonce.slice(2)]) {
      expect(
        hashTypedData(
          buildStreamChallengeTypedData(
            { nonce: value, taker: TAKER, expiresAt: 1735689600000n },
            TAKER,
          ),
        ),
      ).toEqual(digest)
    }
  })
})
