import { it, expect, describe } from 'vitest'
import { secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes as fromHex } from '@noble/hashes/utils'
import { Any } from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import { EthAccount } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/account_pb'
import { escapeGoJson } from './json.js'
import { ValidationError, UnexpectedResponseError } from '../errors/index.js'
import {
  decodeAccountAny,
  ETH_ACCOUNT_TYPE_URL,
  BASE_ACCOUNT_TYPE_URL,
} from './tx.js'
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
    'cosmos1rfjz7r3u8t65teavh5utquj3kwvsj983h8v5rc',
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
    expect(bytesToHex(signature)).toBe(
      '90561ffab014642dbe893efdc7da2cca1c46336e4abd678d15228c9246d74828' +
        '058265adc3acfe75be5a6c1f23f12394521c5a6c423e0c636f9cf97eec4a7a07',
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
    expect(bytesToHex(signature)).toBe(
      '6d984cb119a49c4d3eb4524ea7dde95a3a9537b62364fd6c03e2ea938b84e8d8' +
        '138839d815e6ddd6ea8c26dc5ce03d2f61b58730386563a3796b1510c5ee9d141c',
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
    expect(hash('int8', -128)).toHaveLength(32)
    expect(hash('bytes32', `0x${'00'.repeat(32)}`)).toHaveLength(32)
  })

  it('writes the V2 context like the chain, with exact integers', () => {
    const { message } = buildEip712V2TypedData({
      ...TX,
      accountNumber: 2n ** 60n,
      fee: { ...TX.fee, payer: 'inj1payer', granter: 'inj1granter' },
    })

    expect(message.context).toBe(
      '{"account_number":1152921504606846976,"chain_id":"injective-1",' +
        '"fee":{"amount":[{"denom":"inj","amount":"32000000000000"}],' +
        '"gas":200000,"payer":"inj1payer","granter":"inj1granter"},' +
        '"memo":"","sequence":7,"timeout_height":1000}',
    )
  })

  it('rejects messages without the encoding it needs', () => {
    const { typeUrl, value } = sendMsg()
    const params = { ...TX, msgs: [sendMsg(), { typeUrl, value }] }

    expect(() => buildEip712V2TypedData(params)).toThrow(ValidationError)
    expect(() => buildEip712V1TypedData(params)).toThrow(ValidationError)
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
      hashTypedData(
        buildEip712V1TypedData({ ...withValue({ count: 1 }), msgTypes }),
      ),
    ).toHaveLength(32)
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
