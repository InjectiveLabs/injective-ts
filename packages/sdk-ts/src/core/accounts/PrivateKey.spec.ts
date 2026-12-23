import { inspect } from 'node:util'
import { Wallet, hashMessage, verifyMessage } from 'ethers'
import { ChainId, EvmChainId } from '@injectivelabs/ts-types'
import { getStdFee, getDefaultStdFee } from '@injectivelabs/utils'
import * as CosmosTxV1Beta1TxPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { PrivateKey } from './PrivateKey.js'
import {
  MsgSend,
  MsgSignData,
  MsgDecreasePositionMargin,
  MsgIncreasePositionMargin,
} from '../modules/index.js'
import {
  TxClient,
  SIGN_EIP712,
  SIGN_EIP712_V2,
  createTransaction,
  createTxRawEIP712,
  getEip712TypedData,
  createWeb3Extension,
  generateArbitrarySignDoc,
} from '../tx/index.js'

const pk = 'f9db9bf330e23cb7839039e944adef6e9df447b90b503d5b4464c90bea9022f3'
const seedPhrase =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('PrivateKey', () => {
  it('never exposes the key bytes when serialized or inspected', () => {
    const hex = 'a1'.repeat(32)
    const privateKey = PrivateKey.fromHex(hex)
    const bytes = [...Buffer.from(hex, 'hex')].join(',')

    for (const shown of [
      JSON.stringify(privateKey),
      inspect(privateKey, { depth: null, showHidden: true, getters: true }),
    ]) {
      expect(shown).not.toContain(hex)
      expect(shown).not.toContain(bytes)
      expect(shown).not.toContain('161, 161, 161')
    }
    expect(Object.keys(privateKey)).toEqual(['address'])
  })

  it('tells two keys apart by their address', () => {
    const a = PrivateKey.fromHex('a1'.repeat(32))
    const b = PrivateKey.fromHex('b2'.repeat(32))

    expect(a).not.toEqual(b)
    expect(a).toEqual(PrivateKey.fromHex('a1'.repeat(32)))
    expect(JSON.stringify(a)).toBe(JSON.stringify({ address: a.toHex() }))
  })

  it.each([`${pk}\n`, ` ${pk}`, `0x${pk} `, `zz${pk.slice(2)}`, pk.slice(1)])(
    'keeps a malformed key out of the error: %j',
    (input) => {
      expect(() => PrivateKey.fromHex(input)).toThrow(/^invalid private key$/)
    },
  )

  it('works when called through a Proxy (e.g. Vue reactive state)', () => {
    const privateKey = PrivateKey.fromHex('a1'.repeat(32))
    const proxied = new Proxy(privateKey, {})

    expect(proxied.toHex()).toEqual(privateKey.toHex())
    expect(proxied.toPrivateKeyHex()).toEqual(privateKey.toPrivateKeyHex())
    expect(proxied.signHashed(new Uint8Array(32).fill(1))).toEqual(
      privateKey.signHashed(new Uint8Array(32).fill(1)),
    )
  })

  it('returns the correct address derived from a mnemonic', () => {
    const privateKey = PrivateKey.fromMnemonic(seedPhrase)

    expect(privateKey.toBech32()).toEqual(
      'inj1npvwllfr9dqr8erajqqr6s0vxnk2ak55re90dz',
    )
  })

  it('returns the correct PublicKey derived from a private key', () => {
    const privateKey = PrivateKey.fromHex(pk)

    expect(privateKey.toPublicKey().toBase64()).toEqual(
      'A13cTVZCuTg+Lwh7LuiLcgf2KG68nzEOnfFAbszCwxgT',
    )
  })

  it('returns the correct PublicKey derived from a private key starting with 0x', () => {
    const privateKey = PrivateKey.fromHex('0x' + pk)

    expect(privateKey.toPublicKey().toBase64()).toEqual(
      'A13cTVZCuTg+Lwh7LuiLcgf2KG68nzEOnfFAbszCwxgT',
    )
  })

  it('returns true when verifying signature for a particular EIP712', async () => {
    const expectedSignature =
      'e75db7f206927afd916b1423ed04fca37d2ac19662b220edc7d14f164b3af8f4727bb0f5b1f1372fd25675aebed92a5467cc55d2f38774a794a14bc59212c7d41c'
    const eip712 = {
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
          { name: 'verifyingContract', type: 'address' },
          { name: 'salt', type: 'string' },
        ],
        Tx: [
          { name: 'context', type: 'string' },
          { name: 'msgs', type: 'string' },
        ],
      },
      primaryType: 'Tx',
      domain: {
        name: 'Injective Web3',
        version: '1.0.0',
        chainId: '0xaa36a7',
        verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
        salt: '0',
      },
      message: {
        context:
          '{"account_number":17,"chain_id":"injective-888","fee":{"amount":[{"denom":"inj","amount":"71101500000000"}],"gas":142203,"payer":"inj17gkuet8f6pssxd8nycm3qr9d9y699rupv6397z"},"memo":"","sequence":21979,"timeout_height":30038262}',
        msgs: '[{"@type":"/injective.exchange.v1beta1.MsgCreateSpotMarketOrder","sender":"inj1hkhdaj2a2clmq5jq6mspsggqs32vynpk228q3r","order":{"market_id":"0x0611780ba69656949525013d947713300f56c37b6175e02f26bffa495c3208fe","order_info":{"subaccount_id":"0xbdaedec95d563fb05240d6e01821008454c24c36000000000000000000000000","fee_recipient":"inj1jv65s3grqf6v6jl3dp4t6c9t9rk99cd8dkncm8","price":"0.000000000024039000","quantity":"41000000000000000.000000000000000000","cid":""},"order_type":"BUY","trigger_price":"0.000000000000000000"}}]',
      },
    }
    const privateKey = PrivateKey.fromHex(pk)
    const signature = await privateKey.signTypedData(eip712)

    expect(Buffer.from(signature).toString('hex')).toEqual(expectedSignature)
  })

  it('returns true when verifying signature for a public key and eip712', async () => {
    const signature =
      '0xe75db7f206927afd916b1423ed04fca37d2ac19662b220edc7d14f164b3af8f4727bb0f5b1f1372fd25675aebed92a5467cc55d2f38774a794a14bc59212c7d41c'
    const publicKey =
      '035ddc4d5642b9383e2f087b2ee88b7207f6286ebc9f310e9df1406eccc2c31813'
    const eip712 = {
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
          { name: 'verifyingContract', type: 'address' },
          { name: 'salt', type: 'string' },
        ],
        Tx: [
          { name: 'context', type: 'string' },
          { name: 'msgs', type: 'string' },
        ],
      },
      primaryType: 'Tx',
      domain: {
        name: 'Injective Web3',
        version: '1.0.0',
        chainId: '0xaa36a7',
        verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
        salt: '0',
      },
      message: {
        context:
          '{"account_number":17,"chain_id":"injective-888","fee":{"amount":[{"denom":"inj","amount":"71101500000000"}],"gas":142203,"payer":"inj17gkuet8f6pssxd8nycm3qr9d9y699rupv6397z"},"memo":"","sequence":21979,"timeout_height":30038262}',
        msgs: '[{"@type":"/injective.exchange.v1beta1.MsgCreateSpotMarketOrder","sender":"inj1hkhdaj2a2clmq5jq6mspsggqs32vynpk228q3r","order":{"market_id":"0x0611780ba69656949525013d947713300f56c37b6175e02f26bffa495c3208fe","order_info":{"subaccount_id":"0xbdaedec95d563fb05240d6e01821008454c24c36000000000000000000000000","fee_recipient":"inj1jv65s3grqf6v6jl3dp4t6c9t9rk99cd8dkncm8","price":"0.000000000024039000","quantity":"41000000000000000.000000000000000000","cid":""},"order_type":"BUY","trigger_price":"0.000000000000000000"}}]',
      },
    }

    expect(
      await PrivateKey.verifySignature({
        eip712,
        signature,
        publicKey: publicKey,
      }),
    ).toBe(true)
  })

  describe('verifySignature public key matching', async () => {
    const eip712 = {
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }],
        Mail: [{ name: 'contents', type: 'string' }],
      },
      primaryType: 'Mail',
      domain: { name: 'Test' },
      message: { contents: 'hello' },
    }
    const signer = new Wallet(pk).signingKey
    const signature = `0x${Buffer.from(
      await PrivateKey.fromHex(pk).signTypedData(eip712),
    ).toString('hex')}`
    const verify = (publicKey: string) =>
      PrivateKey.verifySignature({ eip712, signature, publicKey })

    it.each([
      ['compressed', signer.compressedPublicKey],
      ['uncompressed', signer.publicKey],
      ['without 0x', signer.compressedPublicKey.slice(2)],
      ['upper case', `0x${signer.compressedPublicKey.slice(2).toUpperCase()}`],
    ])('accepts the signer key (%s)', async (_, publicKey) => {
      expect(await verify(publicKey)).toBe(true)
    })

    it('accepts the signature without 0x', async () => {
      expect(
        await PrivateKey.verifySignature({
          eip712,
          signature: signature.slice(2),
          publicKey: signer.compressedPublicKey,
        }),
      ).toBe(true)
      expect(
        await PrivateKey.fromHex(pk).verifyThisPkSignature({
          eip712,
          signature: signature.slice(2),
        }),
      ).toBe(true)
    })

    it.each([
      ['empty', ''],
      ['0x', '0x'],
      ['truncated', signer.compressedPublicKey.slice(0, 20)],
      ['another key', Wallet.createRandom().signingKey.compressedPublicKey],
      ['not hex', 'not a key'],
    ])('rejects %s', async (_, publicKey) => {
      expect(await verify(publicKey)).toBe(false)
    })
  })

  describe('verifyCosmosSignature', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const injectiveAddress = privateKey.toBech32()
    const subaccountId = privateKey.toAddress().getSubaccountId(0)
    const messages = {
      MsgIncreasePositionMargin: () =>
        MsgIncreasePositionMargin.fromJSON({
          marketId: `0x${'ab'.repeat(32)}`,
          injectiveAddress,
          srcSubaccountId: subaccountId,
          dstSubaccountId: subaccountId,
          amount: '1.5',
        }),
      MsgDecreasePositionMargin: () =>
        MsgDecreasePositionMargin.fromJSON({
          marketId: `0x${'ab'.repeat(32)}`,
          injectiveAddress,
          srcSubaccountId: subaccountId,
          dstSubaccountId: subaccountId,
          amount: '1.5',
        }),
      MsgSignData: () =>
        MsgSignData.fromJSON({ sender: injectiveAddress, data: 'hello' }),
    }

    const signedTxRaw = async ({
      chainId,
      evmChainId,
      msgs = messages.MsgIncreasePositionMargin(),
      fee = getStdFee({ gas: 150_000 }),
    }: {
      chainId: ChainId
      evmChainId: EvmChainId
      msgs?: MsgSignData | MsgDecreasePositionMargin | MsgIncreasePositionMargin
      fee?: ReturnType<typeof getStdFee>
    }) => {
      const tx = {
        memo: 'memo',
        accountNumber: '17',
        sequence: '3',
        timeoutHeight: '1000',
        chainId,
      }
      const signature = await privateKey.signTypedData(
        getEip712TypedData({ msgs, fee, tx, evmChainId }),
      )
      const { txRaw } = createTransaction({
        message: msgs,
        memo: tx.memo,
        signMode: SIGN_EIP712,
        fee,
        pubKey: privateKey.toPublicKey().toBase64(),
        sequence: 3,
        timeoutHeight: 1000,
        accountNumber: 17,
        chainId,
      })
      const txRawEip712 = createTxRawEIP712(
        txRaw,
        createWeb3Extension({ evmChainId, feePayer: fee.feePayer }),
      )

      txRawEip712.signatures = [signature]

      return txRawEip712
    }
    const signerKey = PrivateKey.fromHex(pk).toPublicKey().toBase64()

    it.each([
      [ChainId.Mainnet, EvmChainId.Mainnet],
      [ChainId.Mainnet, EvmChainId.MainnetEvm],
      [ChainId.Testnet, EvmChainId.Sepolia],
      [ChainId.Testnet, EvmChainId.TestnetEvm],
    ])(
      'accepts a valid signature (%s, EVM chain %s)',
      async (chainId, evmChainId) => {
        expect(
          await PrivateKey.verifyCosmosSignature({
            txRaw: await signedTxRaw({ chainId, evmChainId }),
            signer: { accountNumber: 17, publicKey: signerKey },
          }),
        ).toBe(true)
      },
    )

    it.each(Object.keys(messages))('reads back %s', async (name) => {
      const txRaw = await signedTxRaw({
        chainId: ChainId.Mainnet,
        evmChainId: EvmChainId.Mainnet,
        msgs: messages[name as keyof typeof messages](),
      })

      expect(
        await PrivateKey.verifyCosmosSignature({
          txRaw,
          signer: { accountNumber: 17, publicKey: signerKey },
        }),
      ).toBe(true)
    })

    // The v2 margin messages have the same wire bytes, but their amount is human-readable.
    it.each([
      'MsgIncreasePositionMargin',
      'MsgDecreasePositionMargin',
    ] as const)(
      'does not accept a v1beta1 signature for the v2 %s',
      async (name) => {
        const txRaw = await signedTxRaw({
          chainId: ChainId.Mainnet,
          evmChainId: EvmChainId.Mainnet,
          msgs: messages[name](),
        })
        const body = CosmosTxV1Beta1TxPb.TxBody.fromBinary(txRaw.bodyBytes)

        body.messages[0].typeUrl = `/injective.exchange.v2.${name}`
        txRaw.bodyBytes = CosmosTxV1Beta1TxPb.TxBody.toBinary(body)

        await expect(
          PrivateKey.verifyCosmosSignature({
            txRaw,
            signer: { accountNumber: 17, publicKey: signerKey },
          }),
        ).rejects.toThrow('Unknown message type')
      },
    )

    // EIP712 v1 takes the fee payer from the web3 extension and signs only the fee's amount, gas
    // and that payer; the proto fee payer must be the signer or the extension's payer
    // (injective-core ante/eip712.go, eip712_cosmos.go).
    const otherAddress = PrivateKey.fromHex('11'.repeat(32)).toBech32()
    const verify = (txRaw: CosmosTxV1Beta1TxPb.TxRaw, chainId?: ChainId) =>
      PrivateKey.verifyCosmosSignature({
        txRaw,
        signer: { accountNumber: 17, publicKey: signerKey },
        chainId,
      })
    const mainnetTx = (fee?: ReturnType<typeof getStdFee>) =>
      signedTxRaw({
        chainId: ChainId.Mainnet,
        evmChainId: EvmChainId.Mainnet,
        fee,
      })

    it.each([
      ['a fee payer (web3 extension)', { feePayer: otherAddress }],
      [
        'fee delegation (proto and web3 extension payer)',
        { payer: otherAddress, feePayer: otherAddress },
      ],
      ['the signer as proto fee payer', { payer: injectiveAddress }],
    ])('accepts a signature with %s', async (_, feeOptions) => {
      expect(
        await verify(
          await mainnetTx(getStdFee({ gas: 150_000, ...feeOptions })),
        ),
      ).toBe(true)
    })

    it.each([
      ['another proto fee payer', { payer: otherAddress }],
      ['a fee granter, which the chain leaves out', { granter: otherAddress }],
    ])('rejects a signature with %s', async (_, feeOptions) => {
      expect(
        await verify(
          await mainnetTx(getStdFee({ gas: 150_000, ...feeOptions })),
        ),
      ).toBe(false)
    })

    it('rejects a fee payer set after signing', async () => {
      const txRaw = await mainnetTx()
      const authInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
        txRaw.authInfoBytes,
      )

      authInfo.fee!.payer = otherAddress
      txRaw.authInfoBytes = CosmosTxV1Beta1TxPb.AuthInfo.toBinary(authInfo)

      expect(await verify(txRaw)).toBe(false)
    })

    it('rejects a transaction without a fee', async () => {
      const txRaw = await mainnetTx()
      const authInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
        txRaw.authInfoBytes,
      )

      authInfo.fee = undefined
      txRaw.authInfoBytes = CosmosTxV1Beta1TxPb.AuthInfo.toBinary(authInfo)

      expect(await verify(txRaw)).toBe(false)
    })

    it('rejects a transaction without the web3 extension', async () => {
      const txRaw = await mainnetTx()
      const body = CosmosTxV1Beta1TxPb.TxBody.fromBinary(txRaw.bodyBytes)

      body.extensionOptions = []
      txRaw.bodyBytes = CosmosTxV1Beta1TxPb.TxBody.toBinary(body)

      expect(await verify(txRaw)).toBe(false)
    })

    it('throws for a sign mode other than EIP712 v1', async () => {
      const txRaw = await mainnetTx()
      const authInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
        txRaw.authInfoBytes,
      )
      const sum = authInfo.signerInfos[0].modeInfo!.sum

      if (sum.oneofKind === 'single') {
        sum.single.mode = SIGN_EIP712_V2
      }

      txRaw.authInfoBytes = CosmosTxV1Beta1TxPb.AuthInfo.toBinary(authInfo)

      await expect(verify(txRaw)).rejects.toThrow('EIP712 v1')
    })

    it('verifies a devnet signature when given its chain id', async () => {
      const txRaw = await signedTxRaw({
        chainId: ChainId.Devnet,
        evmChainId: EvmChainId.Sepolia,
      })

      expect(await verify(txRaw, ChainId.Devnet)).toBe(true)
      expect(await verify(txRaw)).toBe(false)
    })

    it.each([
      [ChainId.Mainnet, EvmChainId.Sepolia],
      [ChainId.Testnet, EvmChainId.Mainnet],
      [ChainId.Testnet, EvmChainId.Kovan],
    ])(
      'rejects an EVM chain id the chain refuses (%s, EVM chain %s)',
      async (chainId, evmChainId) => {
        expect(
          await verify(await signedTxRaw({ chainId, evmChainId }), chainId),
        ).toBe(false)
      },
    )

    it.each(['0.000000000000000001', '123456789.123456789012345678'])(
      'reads back a margin amount of %s exactly',
      async (amount) => {
        const txRaw = await signedTxRaw({
          chainId: ChainId.Mainnet,
          evmChainId: EvmChainId.Mainnet,
          msgs: MsgIncreasePositionMargin.fromJSON({
            marketId: `0x${'ab'.repeat(32)}`,
            injectiveAddress,
            srcSubaccountId: subaccountId,
            dstSubaccountId: subaccountId,
            amount,
          }),
        })

        expect(
          await PrivateKey.verifyCosmosSignature({
            txRaw,
            signer: { accountNumber: 17, publicKey: signerKey },
          }),
        ).toBe(true)
      },
    )

    it('rejects another public key or account number', async () => {
      const txRaw = await signedTxRaw({
        chainId: ChainId.Mainnet,
        evmChainId: EvmChainId.Mainnet,
      })
      const otherKey = PrivateKey.generate().privateKey.toPublicKey().toBase64()

      expect(
        await PrivateKey.verifyCosmosSignature({
          txRaw,
          signer: { accountNumber: 17, publicKey: otherKey },
        }),
      ).toBe(false)
      expect(
        await PrivateKey.verifyCosmosSignature({
          txRaw,
          signer: { accountNumber: 18, publicKey: signerKey },
        }),
      ).toBe(false)
    })
  })

  it('returns true when checking a pk signature against the signer public key', async () => {
    const message = 'this is a test message'
    const messageHash = hashMessage(message)

    const wallet = new Wallet(pk)
    const privateKey = PrivateKey.fromHex(pk)

    const ethersSignature = await wallet.signMessage(message)
    const ethersVerifiedSigner = verifyMessage(message, ethersSignature)
    const ethersSignatureVerifiedCorrectly =
      ethersVerifiedSigner.toLowerCase() === wallet.address.toLowerCase()
    expect(ethersSignatureVerifiedCorrectly).toBe(true)

    const privKeySignatureArray = privateKey.signHashed(
      Buffer.from(messageHash.slice(2), 'hex'),
    )
    const privKeySignature = `0x${Buffer.from(privKeySignatureArray).toString(
      'hex',
    )}`
    const privKeyVerifiedSigner = verifyMessage(message, privKeySignature)
    const privKeySignatureVerifiedCorrectly =
      privKeyVerifiedSigner.toLowerCase() === wallet.address.toLowerCase()
    expect(privKeySignatureVerifiedCorrectly).toBe(true)
  })

  it('returns true when verifying arbitrary message', async () => {
    const privateKey = PrivateKey.fromHex(pk)

    const message = 'testing ADR-36'
    const { signDocBuff } = generateArbitrarySignDoc(
      message,
      privateKey.toBech32(),
    )
    const signature = await privateKey.sign(signDocBuff)

    expect(
      PrivateKey.verifyArbitrarySignature({
        signature: Buffer.from(signature).toString('hex'),
        signDoc: signDocBuff,
        publicKey: privateKey.toPublicKey().toHex(),
      }),
    ).toBe(true)
  })
})

describe('Transaction signing flow', () => {
  const createTestMsg = (injectiveAddress: string) =>
    MsgSend.fromJSON({
      amount: { denom: 'inj', amount: '10000000000000000' },
      srcInjectiveAddress: injectiveAddress,
      dstInjectiveAddress: injectiveAddress,
    })

  const createTestTransaction = (privateKey: PrivateKey) => {
    const injectiveAddress = privateKey.toBech32()
    const pubKey = privateKey.toPublicKey().toBase64()
    const msg = createTestMsg(injectiveAddress)

    return createTransaction({
      pubKey,
      message: msg,
      chainId: 'injective-1',
      fee: getDefaultStdFee(),
      sequence: 0,
      timeoutHeight: 12345678,
      accountNumber: 12345,
    })
  }

  it('creates a valid MsgSend with correct type URL', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const msg = createTestMsg(privateKey.toBech32())

    expect(msg.toProto()).toBeDefined()
    expect(msg.toDirectSign().type).toBe('/cosmos.bank.v1beta1.MsgSend')
  })

  it('creates a transaction with txRaw and signBytes', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const { txRaw, signBytes } = createTestTransaction(privateKey)

    expect(txRaw.bodyBytes).toBeDefined()
    expect(txRaw.authInfoBytes).toBeDefined()
    expect(signBytes.length).toBeGreaterThan(0)
    expect(txRaw.signatures.length).toBe(0)
  })

  it('signs transaction bytes and produces a 64-byte secp256k1 signature', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const { signBytes } = createTestTransaction(privateKey)

    const signature = privateKey.sign(signBytes)

    expect(signature).toBeInstanceOf(Uint8Array)
    expect(signature.length).toBe(64)
  })

  it('produces deterministic signatures for the same input', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const { signBytes } = createTestTransaction(privateKey)

    const signature1 = privateKey.sign(signBytes)
    const signature2 = privateKey.sign(signBytes)

    expect(Buffer.from(signature1).toString('hex')).toBe(
      Buffer.from(signature2).toString('hex'),
    )
  })

  it('completes full transaction prepare and sign flow', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const { signBytes, txRaw } = createTestTransaction(privateKey)

    const signature = privateKey.sign(signBytes)
    txRaw.signatures = [signature]

    expect(txRaw.signatures.length).toBe(1)
    expect(txRaw.signatures[0]).toBe(signature)
  })

  it('calculates consistent transaction hash', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const { signBytes, txRaw } = createTestTransaction(privateKey)

    txRaw.signatures = [privateKey.sign(signBytes)]
    const txHash = TxClient.hash(txRaw)

    expect(typeof txHash).toBe('string')
    expect(txHash.length).toBe(64)
    expect(TxClient.hash(txRaw)).toBe(txHash)
  })

  it('encodes and decodes transaction correctly', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const { signBytes, txRaw } = createTestTransaction(privateKey)

    txRaw.signatures = [privateKey.sign(signBytes)]

    const encoded = TxClient.encode(txRaw)
    const decoded = TxClient.decode(encoded)

    expect(typeof encoded).toBe('string')
    expect(decoded.bodyBytes).toEqual(txRaw.bodyBytes)
    expect(decoded.authInfoBytes).toEqual(txRaw.authInfoBytes)
  })
})

describe('PrivateKey address derivation', () => {
  it('derives valid bech32 address and consistent Address object', () => {
    const privateKey = PrivateKey.fromHex(pk)

    const injectiveAddress = privateKey.toBech32()
    const address = privateKey.toAddress()

    expect(injectiveAddress).toMatch(/^inj1[a-z0-9]{38}$/)
    expect(address.toBech32()).toBe(injectiveAddress)
  })
})

describe('MsgSend', () => {
  it('handles single amount object', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const injectiveAddress = privateKey.toBech32()

    const msg = MsgSend.fromJSON({
      amount: { denom: 'inj', amount: '10000000000000000' },
      srcInjectiveAddress: injectiveAddress,
      dstInjectiveAddress: injectiveAddress,
    })

    const proto = msg.toProto()
    expect(proto.amount.length).toBe(1)
    expect(proto.amount[0].denom).toBe('inj')
    expect(proto.amount[0].amount).toBe('10000000000000000')
  })

  it('handles array of amounts', () => {
    const privateKey = PrivateKey.fromHex(pk)
    const injectiveAddress = privateKey.toBech32()

    const msg = MsgSend.fromJSON({
      amount: [
        { denom: 'inj', amount: '10000000000000000' },
        { denom: 'peggy0x...', amount: '1000000' },
      ],
      srcInjectiveAddress: injectiveAddress,
      dstInjectiveAddress: injectiveAddress,
    })

    const proto = msg.toProto()
    expect(proto.amount.length).toBe(2)
  })
})
