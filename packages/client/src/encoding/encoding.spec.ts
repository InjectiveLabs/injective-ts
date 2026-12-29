import { it, expect, describe } from 'vitest'
import { secp256k1 } from '@noble/curves/secp256k1'
import { hashTypedData as hashWithViem } from 'viem'
import { Any } from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import {
  bytesToHex,
  utf8ToBytes,
  hexToBytes as fromHex,
} from '@noble/hashes/utils'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { MsgExec } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import { MsgExecuteContract } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/tx_pb'
import { MsgMint } from '@injectivelabs/core-proto-ts-v2/generated/injective/tokenfactory/v1beta1/tx_pb'
import { EthAccount } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/account_pb'
import {
  SignDoc,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { escapeGoJson } from './json.js'
import { assertEip712V1Support } from './eip712.js'
import { encodeProtoMsg } from './encodeProtoMsg.js'
import { ValidationError, UnexpectedResponseError } from '../errors/index.js'
import {
  decodeAccountAny,
  ETH_ACCOUNT_TYPE_URL,
  BASE_ACCOUNT_TYPE_URL,
} from './tx.js'
import {
  toDurationProto,
  toTimestampProto,
  fromTimestampProto,
  formatAminoDuration,
  formatProtoDuration,
  formatAminoTimestamp,
  formatProtoTimestamp,
} from './time.js'
import {
  buildTxRaw,
  parseUnits,
  buildTxBody,
  formatUnits,
  buildSignDoc,
  isEvmAddress,
  buildAuthInfo,
  computeTxHash,
  hashTypedData,
  ethToInjective,
  injectiveToEth,
  buildStdSignDoc,
  encodePubKeyAny,
  normalizeAddress,
  isInjectiveAddress,
  pubKeyToEthAddress,
  encodeWeb3Extension,
  serializeStdSignDoc,
  buildEip712V1TypedData,
  buildEip712V2TypedData,
  normalizeDecimalString,
  recoverTypedDataPubKey,
  computeDirectSignDigest,
  pubKeyToInjectiveAddress,
} from './index.js'
import type { SignModeName } from './index.js'
import type {
  Hex,
  TypedData,
  EncodedMsg,
  Eip712Types,
  InjectiveTypedData,
} from '../types/index.js'

const ADDRESS = 'inj1rfjz7r3u8t65teavh5utquj3kwvsj983f4596g'
const ETH_ADDRESS = '0x1a642f0E3c3aF545E7AcBD38b07251B3990914F1'
const PUB_KEY =
  '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f'
const PRIVATE_KEY = new Uint8Array(32).fill(1)

const sendMsg = (amount = '10000000000000000'): EncodedMsg => {
  const coins = [{ denom: 'inj', amount }]
  const json = { from_address: ADDRESS, to_address: ADDRESS, amount: coins }

  return {
    typeUrl: '/cosmos.bank.v1beta1.MsgSend',
    value: MsgSend.toBinary({
      fromAddress: ADDRESS,
      toAddress: ADDRESS,
      amount: coins,
    }),
    toAmino: () => ({ type: 'cosmos-sdk/MsgSend', value: json }),
    toProtoJson: () => json,
  }
}

const TX = {
  memo: '',
  sequence: 7n,
  accountNumber: 42n,
  timeoutHeight: 1000n,
  chainId: 'injective-1',
  typedDataChainId: 1,
  msgs: [sendMsg()],
  fee: {
    gas: 200000n,
    amount: [{ denom: 'inj', amount: '32000000000000' }],
  },
}

const bodyBytes = (isEip712: boolean) =>
  buildTxBody({
    ...TX,
    extensionOptions: isEip712
      ? [encodeWeb3Extension({ typedDataChainId: TX.typedDataChainId })]
      : [],
  })

const authInfoBytes = (signMode: SignModeName) =>
  buildAuthInfo({
    fee: TX.fee,
    signerInfos: [
      { signMode, sequence: TX.sequence, pubKey: fromHex(PUB_KEY) },
    ],
  })

const signTypedData = (typedData: InjectiveTypedData) => {
  const signature = secp256k1.sign(hashTypedData(typedData), PRIVATE_KEY)

  return new Uint8Array([
    ...signature.toCompactRawBytes(),
    signature.recovery + 27,
  ])
}

describe('addresses', () => {
  it('derives both address forms from the public key', () => {
    const compressed = secp256k1.getPublicKey(PRIVATE_KEY, true)
    const uncompressed = secp256k1.getPublicKey(PRIVATE_KEY, false)

    expect(bytesToHex(compressed)).toBe(PUB_KEY)
    expect(pubKeyToEthAddress(compressed)).toBe(ETH_ADDRESS)
    expect(pubKeyToEthAddress(uncompressed)).toBe(ETH_ADDRESS)
    expect(pubKeyToInjectiveAddress(compressed)).toBe(ADDRESS)
    expect(() => pubKeyToEthAddress(new Uint8Array(33))).toThrow(
      ValidationError,
    )
  })

  it('converts between the address forms', () => {
    expect(ethToInjective(ETH_ADDRESS)).toBe(ADDRESS)
    expect(ethToInjective(ETH_ADDRESS.toLowerCase())).toBe(ADDRESS)
    expect(injectiveToEth(ADDRESS)).toBe(ETH_ADDRESS)
    expect(normalizeAddress(ETH_ADDRESS)).toBe(ADDRESS)
    expect(normalizeAddress(ADDRESS)).toBe(ADDRESS)
    expect(normalizeAddress(ADDRESS.toUpperCase())).toBe(ADDRESS)
  })

  it.each([
    '',
    'inj1',
    '0x1234',
    ADDRESS.replace('6g', '6q'),
    ETH_ADDRESS.replace('E3c', 'e3c'),
    'cosmos1rfjz7r3u8t65teavh5utquj3kwvsj983rurpgs',
  ])('rejects %j', (address) => {
    expect(isEvmAddress(address)).toBe(false)
    expect(isInjectiveAddress(address)).toBe(false)
    expect(() => normalizeAddress(address)).toThrow(ValidationError)
  })
})

describe('decimals', () => {
  it.each([
    ['1.5', 18, 1500000000000000000n],
    ['0.000000000000000001', 18, 1n],
    [
      '123456789012345678901234567890.123456',
      6,
      123456789012345678901234567890123456n,
    ],
    ['-1.5', 1, -15n],
    ['.5', 1, 5n],
    ['1.500', 1, 15n],
    ['007', 0, 7n],
    ['0', 0, 0n],
  ])('parses %s with %i decimals', (value, decimals, expected) => {
    expect(parseUnits(value, decimals)).toBe(expected)
  })

  it.each(['', '.', '-', '1e18', '1,5', ' 1', '0x1', 'NaN', '1.2.3'])(
    'rejects %j',
    (value) => {
      expect(() => parseUnits(value, 18)).toThrow(ValidationError)
      expect(() => normalizeDecimalString(value)).toThrow(ValidationError)
    },
  )

  it('only loses digits when asked to', () => {
    expect(() => parseUnits('1.25', 1)).toThrow(ValidationError)
    expect(parseUnits('1.25', 1, { rounding: 'down' })).toBe(12n)
    expect(parseUnits('1.21', 1, { rounding: 'up' })).toBe(13n)
    expect(parseUnits('1.25', 1, { rounding: 'half-up' })).toBe(13n)
    expect(parseUnits('1.249', 1, { rounding: 'half-up' })).toBe(12n)
    expect(parseUnits('-1.25', 1, { rounding: 'half-up' })).toBe(-13n)
    expect(parseUnits('0.9', 0, { rounding: 'half-up' })).toBe(1n)
  })

  it('formats units', () => {
    expect(formatUnits(1500000000000000000n, 18)).toBe('1.5')
    expect(formatUnits(1n, 18)).toBe('0.000000000000000001')
    expect(formatUnits(-15n, 1)).toBe('-1.5')
    expect(formatUnits(100n, 0)).toBe('100')
    expect(formatUnits(0n, 18)).toBe('0')
    expect(() => formatUnits(1n, 1.5)).toThrow(ValidationError)
  })

  it('normalizes decimal strings', () => {
    expect(normalizeDecimalString('+01.50')).toBe('1.5')
    expect(normalizeDecimalString('-0.00')).toBe('0')
    expect(normalizeDecimalString('.5')).toBe('0.5')
  })
})

describe('Go JSON escaping', () => {
  it('escapes what Go escapes and nothing else', () => {
    expect(escapeGoJson('"<a> & \u2028\u2029 é/"')).toBe(
      '"\\u003ca\\u003e \\u0026 \\u2028\\u2029 é/"',
    )
  })

  it('applies to the V2 context and messages', () => {
    const { message } = buildEip712V2TypedData({
      ...TX,
      memo: 'a<b>&c',
      msgs: [{ ...sendMsg(), toProtoJson: () => ({ note: 'x&y', big: 1n }) }],
    })

    expect(message.context).toContain('"memo":"a\\u003cb\\u003e\\u0026c"')
    expect(message.msgs).toBe(
      '[{"@type":"/cosmos.bank.v1beta1.MsgSend","note":"x\\u0026y","big":"1"}]',
    )
  })

  it('applies to Amino, with sorted keys', () => {
    const signDoc = buildStdSignDoc({ ...TX, memo: 'a&b' })

    expect(new TextDecoder().decode(serializeStdSignDoc(signDoc))).toBe(
      '{"account_number":"42","chain_id":"injective-1",' +
        '"fee":{"amount":[{"amount":"32000000000000","denom":"inj"}],"gas":"200000"},' +
        '"memo":"a\\u0026b","msgs":[{"type":"cosmos-sdk/MsgSend","value":{' +
        '"amount":[{"amount":"10000000000000000","denom":"inj"}],' +
        `"from_address":"${ADDRESS}","to_address":"${ADDRESS}"}}],` +
        '"sequence":"7","timeout_height":"1000"}',
    )
  })
})

describe('golden vectors', () => {
  it('matches the direct sign mode', () => {
    const body = bodyBytes(false)
    const authInfo = authInfoBytes('direct')
    const digest = computeDirectSignDigest(
      buildSignDoc({
        bodyBytes: body,
        authInfoBytes: authInfo,
        chainId: TX.chainId,
        accountNumber: TX.accountNumber,
      }),
    )
    const signature = secp256k1.sign(digest, PRIVATE_KEY).toCompactRawBytes()

    expect(bytesToHex(digest)).toBe(
      '0eaf82c53757b188884fb56acfa54f26c427e46f60eb2c2638fc3958b95e76b4',
    )
    expect(
      computeTxHash(
        buildTxRaw({
          bodyBytes: body,
          authInfoBytes: authInfo,
          signatures: [signature],
        }),
      ),
    ).toBe('841C22BA8A66D8E48EDC3B7830141DC0F2BC9173903290DFE742702CD245E898')
  })

  it('matches EIP-712 V2', () => {
    const typedData = buildEip712V2TypedData(TX)
    const signature = signTypedData(typedData)

    expect(bytesToHex(hashTypedData(typedData))).toBe(
      '48b28c3117692be96797a21bcfbb3b1118b87ea72ac532ffa5ab1d3dbbef7d22',
    )
    expect(
      computeTxHash(
        buildTxRaw({
          bodyBytes: bodyBytes(true),
          authInfoBytes: authInfoBytes('eip712V2'),
          signatures: [signature],
        }),
      ),
    ).toBe('D46BA504FE8EE06CC1E9A90DC8D494DC5F603A2F7CB711901A8739B2F1FE46E0')
  })

  it('matches EIP-712 V1', () => {
    const typedData = buildEip712V1TypedData(TX)
    const signature = signTypedData(typedData)

    expect(bytesToHex(hashTypedData(typedData))).toBe(
      '306539838275e941ed6dd15a5147b54a6fe139794a1664b7dc1b783d578939c2',
    )
    expect(
      computeTxHash(
        buildTxRaw({
          bodyBytes: bodyBytes(true),
          authInfoBytes: authInfoBytes('aminoJson'),
          signatures: [signature],
        }),
      ),
    ).toBe('ADD8C18622FD962C6DF32143A8C7B99D04D1D86919D96621E1E8617365BDF26C')
  })

  it('recovers the public key from the V2 signature', () => {
    const typedData = buildEip712V2TypedData(TX)
    const rs =
      '6d984cb119a49c4d3eb4524ea7dde95a3a9537b62364fd6c03e2ea938b84e8d8' +
      '138839d815e6ddd6ea8c26dc5ce03d2f61b58730386563a3796b1510c5ee9d14'
    const recover = (signature: Hex) =>
      bytesToHex(recoverTypedDataPubKey(typedData, signature))

    expect(recover(`0x${rs}1c`)).toBe(PUB_KEY)
    expect(recover(`0x${rs}01`)).toBe(PUB_KEY)
    expect(() => recover(`0x${rs}`)).toThrow('65-byte')
    expect(() => recover(`0x${rs}25`)).toThrow('recovery id')
  })
})

describe('EIP-712', () => {
  const EIP712Domain = [
    { name: 'name', type: 'string' },
    { name: 'version', type: 'string' },
    { name: 'chainId', type: 'uint256' },
    { name: 'verifyingContract', type: 'address' },
    { name: 'salt', type: 'bytes32' },
  ]
  const domain = {
    version: '1',
    name: 'Exchange',
    chainId: 42161n,
    salt: `0x${'ab'.repeat(32)}`,
    verifyingContract: `0x${'11'.repeat(20)}`,
  }
  const address = (byte: string) => `0x${byte.repeat(20)}`

  it.each<[string, TypedData]>([
    ['the EIP-712 V2 of a transaction', buildEip712V2TypedData(TX)],
    ['the EIP-712 V1 of a transaction', buildEip712V1TypedData(TX)],
    [
      'nested structs in arrays',
      {
        domain,
        primaryType: 'Order',
        types: {
          EIP712Domain,
          Order: [
            { name: 'legs', type: 'Leg[]' },
            { name: 'pair', type: 'Leg[2]' },
            { name: 'maker', type: 'Party' },
          ],
          Leg: [
            { name: 'party', type: 'Party' },
            { name: 'delta', type: 'int128' },
          ],
          Party: [
            { name: 'wallet', type: 'address' },
            { name: 'tags', type: 'string[]' },
          ],
        },
        message: {
          maker: { wallet: address('22'), tags: [] },
          legs: [],
          pair: [
            { delta: -5n, party: { wallet: address('33'), tags: ['a', 'é'] } },
            { delta: 7, party: { wallet: address('44'), tags: [''] } },
          ],
        },
      },
    ],
    [
      'bytes and matrices',
      {
        primaryType: 'Blob',
        domain: { name: 'Blobs' },
        types: {
          EIP712Domain: [{ name: 'name', type: 'string' }],
          Blob: [
            { name: 'raw', type: 'bytes' },
            { name: 'empty', type: 'bytes' },
            { name: 'selector', type: 'bytes4' },
            { name: 'chunks', type: 'bytes[]' },
            { name: 'matrix', type: 'uint8[2][]' },
            { name: 'max', type: 'uint256' },
            { name: 'isFinal', type: 'bool' },
          ],
        },
        message: {
          raw: `0x${'fe'.repeat(40)}`,
          empty: '0x',
          selector: '0x12345678',
          chunks: ['0x01', '0x'],
          matrix: [
            [1, 2],
            [3, 255],
          ],
          max: 2n ** 256n - 1n,
          isFinal: true,
        },
      },
    ],
    [
      'a domain without fields',
      {
        domain: {},
        primaryType: 'Ping',
        message: { id: 1 },
        types: { EIP712Domain: [], Ping: [{ name: 'id', type: 'uint32' }] },
      },
    ],
    [
      'only a domain',
      {
        domain,
        message: {},
        types: { EIP712Domain },
        primaryType: 'EIP712Domain',
      },
    ],
  ])('hashes %s like viem', (_, typedData) => {
    expect(bytesToHex(hashTypedData(typedData))).toBe(
      hashWithViem(typedData as Parameters<typeof hashWithViem>[0]).slice(2),
    )
  })

  it('hashes the example of the EIP', () => {
    // From https://eips.ethereum.org/assets/eip-712/Example.js, whose domain
    // has no salt.
    const typedData = {
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
          { name: 'verifyingContract', type: 'address' },
        ],
        Person: [
          { name: 'name', type: 'string' },
          { name: 'wallet', type: 'address' },
        ],
        Mail: [
          { name: 'from', type: 'Person' },
          { name: 'to', type: 'Person' },
          { name: 'contents', type: 'string' },
        ],
      },
      primaryType: 'Mail',
      domain: {
        name: 'Ether Mail',
        version: '1',
        chainId: 1,
        verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
        salt: '',
      },
      message: {
        from: {
          name: 'Cow',
          wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826',
        },
        to: {
          name: 'Bob',
          wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
        },
        contents: 'Hello, Bob!',
      },
    }

    expect(bytesToHex(hashTypedData(typedData))).toBe(
      'be609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2',
    )
  })

  it('hashes a domain that only has a name', () => {
    const typedData: InjectiveTypedData = {
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }],
        AutoSign: [{ name: 'message', type: 'string' }],
      },
      primaryType: 'AutoSign',
      domain: { name: 'TrueCurrent' },
      message: {
        message:
          'truecurrent session key v1 | internal | ' +
          'inj1r8n7xah8cgfm0el8u3kvwzja6zrd4le2krtp7d',
      },
    }
    const types = {
      ...typedData.types,
      EIP712Domain: buildEip712V2TypedData(TX).types.EIP712Domain,
    }

    expect(bytesToHex(hashTypedData(typedData))).toBe(
      '2c02bf81ec30e03ad6fb08e9a675236d4b4fe4e1c8a687cac4a9b3e5126c0039',
    )
    expect(() => hashTypedData({ ...typedData, types })).toThrow(
      ValidationError,
    )
  })

  it('rejects values that do not match their type', () => {
    const { types, ...rest } = buildEip712V2TypedData(TX)
    const hash = (type: string, value: unknown) =>
      hashTypedData({
        ...rest,
        types: { ...types, Tx: [{ name: 'field', type }] },
        message: { field: value },
      })

    expect(() => hash('uint8', 256)).toThrow('does not fit')
    expect(() => hash('int8', -129)).toThrow('does not fit')
    expect(() => hash('uint256', 1.5)).toThrow('Expected an integer')
    expect(() => hash('string', undefined)).toThrow('Expected a string')
    expect(() => hash('address', '0x12')).toThrow('Expected 20 bytes')
    expect(() => hash('bytes4', '0x12')).toThrow('Expected 4 bytes')
    expect(() => hash('string[2]', ['a'])).toThrow('Expected an array')
    expect(() => hash('unknown', 1)).toThrow('Unknown EIP-712 type')
    expect(() => hash('int8', -128)).not.toThrow()
    expect(() => hash('bytes32', `0x${'00'.repeat(32)}`)).not.toThrow()
  })

  it('writes the V2 context like the chain, with exact integers', () => {
    const fee = { ...TX.fee, payer: 'inj1payer', granter: 'inj1granter' }
    const { message } = buildEip712V2TypedData({
      ...TX,
      fee,
      accountNumber: 2n ** 60n,
    })
    const authInfo = AuthInfo.fromBinary(
      buildAuthInfo({ fee, signerInfos: [] }),
    )

    expect(message.context).toBe(
      '{"account_number":1152921504606846976,"chain_id":"injective-1",' +
        '"fee":{"amount":[{"denom":"inj","amount":"32000000000000"}],' +
        '"gas":200000,"payer":"inj1payer"},' +
        '"memo":"","sequence":7,"timeout_height":1000}',
    )
    expect(authInfo.fee?.granter).toBe('inj1granter')
  })

  it('rejects messages without the encoding it needs', () => {
    const { typeUrl, value } = sendMsg()
    const params = { ...TX, msgs: [sendMsg(), { typeUrl, value }] }

    expect(() => buildEip712V2TypedData(params)).toThrow(ValidationError)
    expect(() => buildEip712V1TypedData(params)).toThrow(ValidationError)
  })

  it('refuses V1 for messages that need V2, even with their types', () => {
    const msg = { ...sendMsg(), eip712V1UnsupportedReason: 'it has integers' }
    const params = { ...TX, msgs: [sendMsg(), msg] }
    const { Coin: _coin, ...msgTypes } = buildEip712V1TypedData(TX).types
    const build = () => buildEip712V1TypedData({ ...params, msgTypes })

    expect(build).toThrow(ValidationError)
    expect(build).toThrow(
      'EIP-712 V1 does not support /cosmos.bank.v1beta1.MsgSend: ' +
        'it has integers. Use V2',
    )
    expect(buildEip712V2TypedData(params)).toEqual(
      buildEip712V2TypedData({ ...TX, msgs: [sendMsg(), sendMsg()] }),
    )
  })

  it('refuses V1 payloads that the chain could not verify', () => {
    const withValue = (value: Record<string, unknown>) => ({
      ...TX,
      msgs: [{ ...sendMsg(), toAmino: () => ({ type: 'test', value }) }],
    })
    const msgTypes: Eip712Types = {
      MsgValue: [{ name: 'count', type: 'uint64' }],
    }

    expect(() =>
      buildEip712V1TypedData({ ...TX, fee: { ...TX.fee, granter: ADDRESS } }),
    ).toThrow('fee granter')
    expect(() => buildEip712V1TypedData(withValue({ count: 1 }))).toThrow(
      '"count" can\'t be inferred',
    )
    expect(() => buildEip712V1TypedData(withValue({ list: [] }))).toThrow(
      '"list" can\'t be inferred',
    )
    expect(() =>
      buildEip712V1TypedData(withValue({ list: [{ a: '1' }, { b: '1' }] })),
    ).toThrow('"list" can\'t be inferred')
    expect(() =>
      buildEip712V1TypedData({
        ...TX,
        msgs: [sendMsg(), ...withValue({ other: 'x' }).msgs],
      }),
    ).toThrow('same shape')
    expect(
      buildEip712V1TypedData({ ...withValue({ count: 1 }), msgTypes }).types,
    ).toMatchObject(msgTypes)
  })
})

describe('timestamps', () => {
  it.each([
    ['a date', new Date('2030-01-01T00:00:00Z')],
    ['a number', 1893456000],
    ['a bigint', 1893456000n],
  ])('has no fraction for whole seconds given as %s', (_, input) => {
    const timestamp = toTimestampProto(input)

    expect(timestamp).toEqual({ seconds: 1893456000n, nanos: 0 })
    expect(formatProtoTimestamp(timestamp)).toBe('2030-01-01T00:00:00Z')
    expect(formatAminoTimestamp(timestamp)).toBe('2030-01-01T00:00:00Z')
  })

  it.each([
    [500_000_000, '.500', '.5'],
    [120_000_000, '.120', '.12'],
    [123_456_000, '.123456', '.123456'],
    [500_000, '.000500', '.0005'],
    [1_200, '.000001200', '.0000012'],
    [1, '.000000001', '.000000001'],
  ])('formats %i nanoseconds like the chain', (nanos, proto, amino) => {
    const timestamp = { seconds: 0n, nanos }

    expect(formatProtoTimestamp(timestamp)).toBe(`1970-01-01T00:00:00${proto}Z`)
    expect(formatAminoTimestamp(timestamp)).toBe(`1970-01-01T00:00:00${amino}Z`)
  })

  it.each([
    ['2030-01-01T00:00:00.123Z', 1893456000n, 123_000_000],
    ['1969-12-31T23:59:59.900Z', -1n, 900_000_000],
    ['0001-01-01T00:00:00.000Z', -62135596800n, 0],
    ['9999-12-31T23:59:59.999Z', 253402300799n, 999_000_000],
  ])('converts %s both ways', (iso, seconds, nanos) => {
    const timestamp = toTimestampProto(new Date(iso))

    expect(timestamp).toEqual({ seconds, nanos })
    expect(fromTimestampProto(timestamp)?.toISOString()).toBe(iso)
  })

  it('has no date without a timestamp', () => {
    expect(fromTimestampProto()).toBeUndefined()
  })

  it.each([
    ['an invalid date', new Date(Number.NaN)],
    ['a fraction of a second', 1.5],
    ['milliseconds', 1893456000000],
    ['a year before 1', -62135596801n],
  ])('rejects %s', (_, input) => {
    expect(() => toTimestampProto(input)).toThrow(ValidationError)
  })
})

describe('durations', () => {
  it.each([
    [86400n, 0, '86400s', '86400000000000'],
    [1n, 500_000_000, '1.500s', '1500000000'],
    [0n, 1, '0.000000001s', '1'],
    [0n, 0, '0s', '0'],
    [-1n, -500_000_000, '-1.500s', '-1500000000'],
    [0n, -500_000_000, '-0.500s', '-500000000'],
  ])(
    'formats %i seconds and %i nanoseconds',
    (seconds, nanos, proto, amino) => {
      expect(formatProtoDuration({ seconds, nanos })).toBe(proto)
      expect(formatAminoDuration({ seconds, nanos })).toBe(amino)
    },
  )

  it('takes whole seconds', () => {
    expect(toDurationProto(86400)).toEqual({ seconds: 86400n, nanos: 0 })
    expect(toDurationProto(86400n)).toEqual({ seconds: 86400n, nanos: 0 })
    expect(() => toDurationProto(0.5)).toThrow(ValidationError)
  })
})

describe('accounts', () => {
  const baseAccount = {
    address: ADDRESS,
    sequence: 7n,
    accountNumber: 42n,
    pubKey: encodePubKeyAny(fromHex(PUB_KEY)),
  }
  const expected = {
    address: ADDRESS,
    sequence: 7n,
    accountNumber: 42n,
    pubKey: fromHex(PUB_KEY),
  }

  it('decodes both account types', () => {
    const ethAccount: Any = {
      typeUrl: ETH_ACCOUNT_TYPE_URL,
      value: EthAccount.toBinary({ baseAccount, codeHash: new Uint8Array() }),
    }

    expect(decodeAccountAny(ethAccount)).toEqual(expected)
    expect(
      decodeAccountAny({
        typeUrl: BASE_ACCOUNT_TYPE_URL,
        value: BaseAccount.toBinary(baseAccount),
      }),
    ).toEqual(expected)
  })

  it('leaves out the public key of a new account', () => {
    const { pubKey: _pubKey, ...newAccount } = baseAccount

    expect(
      decodeAccountAny({
        typeUrl: BASE_ACCOUNT_TYPE_URL,
        value: BaseAccount.toBinary(newAccount),
      }),
    ).toEqual(newAccount)
  })

  it('rejects other account types', () => {
    expect(() =>
      decodeAccountAny({
        typeUrl: '/cosmos.auth.v1beta1.ModuleAccount',
        value: new Uint8Array(),
      }),
    ).toThrow(UnexpectedResponseError)
  })
})

describe('encodeProtoMsg', () => {
  const amount = { denom: 'factory/x/gold', amount: '5' }
  const params = { type: MsgMint, message: { sender: ADDRESS, amount } }

  it('writes the JSON of the chain, which leaves defaults out of Amino', () => {
    const msg = encodeProtoMsg({
      ...params,
      eip712V1FieldTypes: {},
      aminoType: 'injective/tokenfactory/mint',
    })

    expect(msg.toProtoJson?.()).toEqual({
      '@type': '/injective.tokenfactory.v1beta1.MsgMint',
      sender: ADDRESS,
      amount,
      receiver: '',
    })
    expect(msg.toAmino?.()).toEqual({
      type: 'injective/tokenfactory/mint',
      value: { sender: ADDRESS, amount },
    })
    expect(() => assertEip712V1Support([msg])).not.toThrow()
  })

  it('writes empty bytes as null, like the chain', () => {
    const toJson = (type: Parameters<typeof encodeProtoMsg>[0]) =>
      encodeProtoMsg(type).toProtoJson?.()

    expect(toJson({ type: SignDoc, message: { chainId: 'a' } })).toEqual({
      '@type': '/cosmos.tx.v1beta1.SignDoc',
      body_bytes: null,
      auth_info_bytes: null,
      chain_id: 'a',
      account_number: '0',
    })
    expect(
      toJson({
        type: SignDoc,
        message: { bodyBytes: new Uint8Array([1]) },
      }),
    ).toMatchObject({ body_bytes: 'AQ==' })
  })

  it('refuses to guess the JSON of a contract', () => {
    const execute = encodeProtoMsg({
      type: MsgExecuteContract,
      aminoType: 'wasm/MsgExecuteContract',
      message: { sender: ADDRESS, msg: utf8ToBytes('{"deposit":{}}') },
    })

    expect(execute.toProtoJson).toThrow('the JSON of a contract')
    expect(execute.toAmino).toThrow('the JSON of a contract')
    expect(MsgExecuteContract.fromBinary(execute.value)).toMatchObject({
      sender: ADDRESS,
    })
  })

  it('takes the JSON of messages that protobuf-ts can not write', () => {
    const exec = {
      type: MsgExec,
      message: { grantee: ADDRESS, msgs: [{ typeUrl: '/x.Msg' }] },
    }
    const toProtoJson = () => ({ grantee: ADDRESS, msgs: [] })

    expect(encodeProtoMsg(exec).toProtoJson).toThrow('Pass `toProtoJson`')
    expect(encodeProtoMsg({ ...exec, toProtoJson }).toProtoJson?.()).toEqual({
      '@type': '/cosmos.authz.v1beta1.MsgExec',
      grantee: ADDRESS,
      msgs: [],
    })
  })
})
