import { it, expect, describe, expectTypeOf } from 'vitest'
import { utf8ToBytes, bytesToUtf8 } from '@noble/hashes/utils'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import {
  MsgExecuteContract,
  MsgMigrateContract,
  MsgInstantiateContract,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/tx_pb'
import {
  signer,
  FIXED_TX,
  catchError,
  BLOCK_HEIGHT,
  createTestChain,
} from '../testing.js'
import {
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import {
  ethToInjective,
  injectiveToEth,
  buildStdSignDoc,
  serializeStdSignDoc,
  buildEip712V1TypedData,
  buildEip712V2TypedData,
} from '../../encoding/index.js'
import {
  wasm,
  execute,
  migrate,
  instantiate,
  ExecuteError,
  prepareExecute,
  prepareMigrate,
  fetchContractInfo,
  prepareInstantiate,
  fetchRawContractState,
  fetchSmartContractState,
  FetchSmartContractStateError,
} from './index.js'
import type {
  Signer,
  TxReceipt,
  EncodedMsg,
  BroadcastHandle,
} from '../../types/index.js'

const { address: SENDER } = await signer.getAccount()
const CONTRACT = ethToInjective(`0x${'33'.repeat(20)}`)
const ADMIN = ethToInjective(`0x${'44'.repeat(20)}`)
const USDT = 'peggy0xdAC17F958D2ee523a2206206994597C13D831ec7'

const MSG = { swap: { to: '<b>', min: 10n ** 20n }, alpha: [1, { z: 1, a: 2 }] }
const MSG_JSON =
  '{"swap":{"to":"<b>","min":"100000000000000000000"},"alpha":[1,{"z":1,"a":2}]}'

const FUNDS = [
  { denom: USDT, amount: '2' },
  { denom: 'inj', amount: '0.5' },
  { denom: 'inj', amount: 1n },
  { denom: USDT, amount: '3', raw: true },
]
const COINS = [
  { denom: 'inj', amount: '500000000000000001' },
  { denom: USDT, amount: '2000003' },
]

const withUsdt = () =>
  createTestChain({
    DenomMetadata: () => ({
      metadata: { base: USDT, display: 'USDT', decimals: 6 },
    }),
  })

const signParams = (msg: EncodedMsg) => ({
  msgs: [msg],
  chainId: 'injective-1',
  sequence: 0n,
  accountNumber: 1n,
  typedDataChainId: 1,
  fee: { gas: 1n, amount: [] },
})

const v2MsgsOf = (msg: EncodedMsg) =>
  buildEip712V2TypedData(signParams(msg)).message.msgs

const expectOnlyV2 = (msg: EncodedMsg) => {
  expect(() => buildEip712V1TypedData(signParams(msg))).toThrow(
    `EIP-712 V1 does not support ${msg.typeUrl}`,
  )
  expect(() => buildEip712V1TypedData(signParams(msg))).toThrow('Use V2')
}

const pathOf = (error: unknown) =>
  (error as ValidationError).issues.map(({ path }) => path)

describe('fetchContractInfo', () => {
  const contractInfo = {
    codeId: 12n,
    creator: SENDER,
    admin: '',
    label: 'Swap',
    ibcPortId: '',
  }

  it('returns the info of a contract', async () => {
    const created = { blockHeight: 5n, txIndex: 1n }
    const { calls, reader } = createTestChain({
      ContractInfo: ({ address }) => ({
        address,
        contractInfo: { ...contractInfo, created },
      }),
    })

    expect(
      await fetchContractInfo(reader, { contract: injectiveToEth(CONTRACT) }),
    ).toEqual({ address: CONTRACT, ...contractInfo, created })
    expect(calls[0]!.request).toEqual({ address: CONTRACT })
  })

  it('leaves out what the node does not tell', async () => {
    const { reader } = createTestChain({
      ContractInfo: () => ({ contractInfo }),
    })

    expect(
      await fetchContractInfo(reader, { contract: CONTRACT }),
    ).not.toHaveProperty('created')
  })

  it('is NOT_FOUND without info', async () => {
    const { reader } = createTestChain({ ContractInfo: () => ({}) })
    const error = await catchError(() =>
      fetchContractInfo(reader, { contract: CONTRACT }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('fetchSmartContractState', () => {
  const answerWith = (data: Uint8Array) =>
    createTestChain({ SmartContractState: () => ({ data }) })

  it('encodes the query and decodes the answer', async () => {
    const { calls, reader } = answerWith(utf8ToBytes('{"balance":"1","é":[]}'))
    const state = await fetchSmartContractState<{ balance: string }>(reader, {
      contract: injectiveToEth(CONTRACT),
      query: MSG,
    })

    expectTypeOf(state).toEqualTypeOf<{ balance: string }>()
    expect(state).toEqual({ balance: '1', é: [] })
    expect(calls[0]!.request.address).toBe(CONTRACT)
    expect(bytesToUtf8(calls[0]!.request.queryData)).toBe(MSG_JSON)
  })

  it('sends encoded queries as they are', async () => {
    const { calls, reader } = answerWith(utf8ToBytes('null'))
    const query = utf8ToBytes('{ "config": {} }')

    expect(
      await fetchSmartContractState(reader, { contract: CONTRACT, query }),
    ).toBeNull()
    expect(calls[0]!.request.queryData).toEqual(query)
  })

  it.each([
    ['malformed JSON', utf8ToBytes('{"balance":')],
    ['nothing', new Uint8Array()],
    ['invalid UTF-8', new Uint8Array([0x22, 0xff, 0x22])],
  ])('rejects an answer with %s', async (_case, data) => {
    const error = await catchError(() =>
      fetchSmartContractState(answerWith(data).reader, {
        contract: CONTRACT,
        query: { config: {} },
      }),
    )

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(FetchSmartContractStateError.isError(error)).toBe(true)
  })

  it.each([
    ['a string', '{"config":{}}'],
    ['an array', [1]],
    ['a Map', new Map()],
    ['null', null],
  ])('rejects %s as the query', async (_case, query) => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      fetchSmartContractState(reader, {
        contract: CONTRACT,
        query: query as object,
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(pathOf(error)).toEqual(['query'])
    expect(calls).toEqual([])
  })
})

describe('fetchRawContractState', () => {
  it.each(['contract_info', utf8ToBytes('contract_info')])(
    'reads the bytes at %s',
    async (key) => {
      const { calls, reader } = createTestChain({
        RawContractState: () => ({ data: new Uint8Array([1, 2]) }),
      })

      expect(
        await fetchRawContractState(reader, { contract: CONTRACT, key }),
      ).toEqual(new Uint8Array([1, 2]))
      expect(calls[0]!.request).toEqual({
        address: CONTRACT,
        queryData: utf8ToBytes('contract_info'),
      })
    },
  )
})

describe('prepareExecute', () => {
  const request = {
    sender: injectiveToEth(SENDER),
    contract: injectiveToEth(CONTRACT),
    msg: MSG,
  }

  it('defaults to the message that every way of signing supports', async () => {
    const { calls, reader } = createTestChain()
    const msg = await prepareExecute(reader, request)
    const json = {
      sender: SENDER,
      contract: CONTRACT,
      msg: MSG_JSON,
      funds: '0',
    }

    expect(msg.typeUrl).toBe('/injective.wasmx.v1.MsgExecuteContractCompat')
    expect(MsgExecuteContractCompat.fromBinary(msg.value)).toEqual(json)
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({ '@type': msg.typeUrl, ...json }),
    )
    expect(msg.toAmino!()).toEqual({
      type: 'wasmx/MsgExecuteContractCompat',
      value: json,
    })
    expect(() => buildEip712V1TypedData(signParams(msg))).not.toThrow()
    expect(calls).toEqual([])
  })

  it('joins the funds, sorted and each denom once', async () => {
    const msg = await prepareExecute(withUsdt().reader, {
      ...request,
      funds: FUNDS,
    })

    expect(MsgExecuteContractCompat.fromBinary(msg.value).funds).toBe(
      `500000000000000001inj,2000003${USDT}`,
    )
  })

  it('encodes a plain execution with compat: false', async () => {
    const msg = await prepareExecute(withUsdt().reader, {
      ...request,
      funds: FUNDS,
      compat: false,
    })
    const { msg: bytes, ...proto } = MsgExecuteContract.fromBinary(msg.value)

    expect(msg.typeUrl).toBe('/cosmwasm.wasm.v1.MsgExecuteContract')
    expect(proto).toEqual({ sender: SENDER, contract: CONTRACT, funds: COINS })
    expect(bytesToUtf8(bytes)).toBe(MSG_JSON)
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      `{"@type":"${msg.typeUrl}","sender":"${SENDER}","contract":"${CONTRACT}",` +
        `"msg":${MSG_JSON},"funds":${JSON.stringify(COINS)}}`,
    )
    expect(msg.toAmino!()).toEqual({
      type: 'wasm/MsgExecuteContract',
      value: {
        sender: SENDER,
        contract: CONTRACT,
        msg: JSON.parse(MSG_JSON),
        funds: COINS,
      },
    })
    expectOnlyV2(msg)
  })

  it('signs the JSON that the chain rebuilds from the bytes', async () => {
    const msg = await prepareExecute(createTestChain().reader, {
      ...request,
      compat: false,
    })
    const amino = bytesToUtf8(
      serializeStdSignDoc(buildStdSignDoc(signParams(msg))),
    )

    expect(v2MsgsOf(msg)).toContain(
      `"msg":${MSG_JSON.replace('<b>', '\\u003cb\\u003e')},"funds":[]`,
    )
    expect(amino).toContain(
      '"msg":{"alpha":[1,{"a":2,"z":1}],"swap":{"min":"100000000000000000000"',
    )
  })

  it('does not follow later changes to the input', async () => {
    const input = { deposit: { amount: '1' } }
    const msg = await prepareExecute(createTestChain().reader, {
      ...request,
      msg: input,
      compat: false,
    })

    input.deposit.amount = '2'

    expect(msg.toProtoJson!().msg).toEqual({ deposit: { amount: '1' } })
  })

  it.each([
    ['a string', '{}'],
    ['bytes', new Uint8Array([1])],
    ['an array', []],
    ['null', null],
  ])('rejects %s as the message', async (_case, msg) => {
    const error = await catchError(() =>
      prepareExecute(createTestChain().reader, {
        ...request,
        msg: msg as object,
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(pathOf(error)).toEqual(['msg'])
  })

  it('rejects a message that JSON can not represent', async () => {
    const msg: Record<string, unknown> = {}

    msg.self = msg

    const error = await catchError(() =>
      prepareExecute(createTestChain().reader, { ...request, msg }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(pathOf(error)).toEqual(['msg'])
  })

  it('checks all the funds before the first request', async () => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      prepareExecute(reader, {
        ...request,
        funds: [
          { denom: USDT, amount: '1' },
          { denom: 'inj', amount: '0' },
        ],
      }),
    )

    expect(pathOf(error)).toEqual(['funds.1.amount'])
    expect(calls).toEqual([])
  })

  it('tells which funds have too many decimals', async () => {
    const error = await catchError(() =>
      prepareExecute(withUsdt().reader, {
        ...request,
        funds: [
          { denom: 'inj', amount: '1' },
          { denom: USDT, amount: '0.0000001' },
        ],
      }),
    )

    expect(pathOf(error)).toEqual(['funds.1.amount'])
  })

  it('defaults to the address of the signer', async () => {
    const chain = createTestChain()
    const input = { contract: CONTRACT, msg: {} }
    const msg = await prepareExecute(chain.connect(), input)
    const error = await catchError(() => prepareExecute(chain.reader, input))

    expect(MsgExecuteContractCompat.fromBinary(msg.value).sender).toBe(SENDER)
    expect(error).toBeInstanceOf(ValidationError)
    expect(pathOf(error)).toEqual(['sender'])
  })
})

describe('prepareInstantiate', () => {
  const request = { sender: SENDER, codeId: 7n, label: 'Swap', msg: MSG }

  it('encodes the message for every way of signing it', async () => {
    const msg = await prepareInstantiate(withUsdt().reader, {
      ...request,
      admin: injectiveToEth(ADMIN),
      funds: FUNDS,
    })
    const { msg: bytes, ...proto } = MsgInstantiateContract.fromBinary(
      msg.value,
    )

    expect(msg.typeUrl).toBe('/cosmwasm.wasm.v1.MsgInstantiateContract')
    expect(proto).toEqual({
      sender: SENDER,
      admin: ADMIN,
      codeId: 7n,
      label: 'Swap',
      funds: COINS,
    })
    expect(bytesToUtf8(bytes)).toBe(MSG_JSON)
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      `{"@type":"${msg.typeUrl}","sender":"${SENDER}","admin":"${ADMIN}",` +
        `"code_id":"7","label":"Swap","msg":${MSG_JSON},` +
        `"funds":${JSON.stringify(COINS)}}`,
    )
    expect(msg.toAmino!()).toEqual({
      type: 'wasm/MsgInstantiateContract',
      value: {
        sender: SENDER,
        admin: ADMIN,
        code_id: '7',
        label: 'Swap',
        msg: JSON.parse(MSG_JSON),
        funds: COINS,
      },
    })
    expectOnlyV2(msg)
  })

  it.each(['Swap v2 (beta)', 'é 交換 🚀', '€100 = 1^2'])(
    'takes the label %s',
    async (label) => {
      const { value } = await prepareInstantiate(createTestChain().reader, {
        ...request,
        label,
      })

      expect(MsgInstantiateContract.fromBinary(value).label).toBe(label)
    },
  )

  it('keeps an empty admin in proto JSON but not in Amino', async () => {
    const msg = await prepareInstantiate(createTestChain().reader, request)

    expect(msg.toProtoJson!()).toMatchObject({ admin: '', funds: [] })
    expect(msg.toAmino!().value).not.toHaveProperty('admin')
    expect(msg.toAmino!().value).toMatchObject({ funds: [] })
  })

  it.each([
    [{ codeId: 0n }, 'codeId'],
    [{ codeId: 2n ** 64n }, 'codeId'],
    [{ label: '' }, 'label'],
    [{ label: 'é'.repeat(65) }, 'label'],
    [{ label: ' Swap' }, 'label'],
    [{ label: 'Swap ' }, 'label'],
    [{ label: '\u00a0Swap' }, 'label'],
    [{ label: 'Swap\n' }, 'label'],
    [{ label: 'Sw\tap' }, 'label'],
    [{ label: 'Sw\u0000ap' }, 'label'],
    [{ label: 'Sw\u200bap' }, 'label'],
    [{ label: 'Sw\u2028ap' }, 'label'],
    [{ admin: 'nope' }, 'admin'],
  ])('rejects %o', async (overrides, path) => {
    const error = await catchError(() =>
      prepareInstantiate(createTestChain().reader, {
        ...request,
        ...overrides,
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(new Set(pathOf(error))).toEqual(new Set([path]))
  })
})

describe('prepareMigrate', () => {
  it('encodes the message for every way of signing it', async () => {
    const msg = await prepareMigrate(createTestChain().reader, {
      sender: injectiveToEth(SENDER),
      contract: CONTRACT,
      codeId: 8n,
      msg: MSG,
    })
    const { msg: bytes, ...proto } = MsgMigrateContract.fromBinary(msg.value)

    expect(msg.typeUrl).toBe('/cosmwasm.wasm.v1.MsgMigrateContract')
    expect(proto).toEqual({ sender: SENDER, contract: CONTRACT, codeId: 8n })
    expect(bytesToUtf8(bytes)).toBe(MSG_JSON)
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      `{"@type":"${msg.typeUrl}","sender":"${SENDER}","contract":"${CONTRACT}",` +
        `"code_id":"8","msg":${MSG_JSON}}`,
    )
    expect(msg.toAmino!()).toEqual({
      type: 'wasm/MsgMigrateContract',
      value: {
        sender: SENDER,
        contract: CONTRACT,
        code_id: '8',
        msg: JSON.parse(MSG_JSON),
      },
    })
    expectOnlyV2(msg)
  })
})

describe('writes', () => {
  const run = { contract: CONTRACT, msg: { deposit: {} } }
  const create = { codeId: 7n, label: 'Swap', msg: {} }
  const upgrade = { contract: CONTRACT, codeId: 8n, msg: {} }

  it('sends one message each', async () => {
    const chain = createTestChain()
    const context = chain.connect()
    const receipts = [
      await execute(context, run, FIXED_TX),
      await execute(context, { ...run, compat: false }, FIXED_TX),
      await instantiate(context, create, FIXED_TX),
      await migrate(context, upgrade, FIXED_TX),
    ]

    expect(receipts.map(({ height }) => height)).toEqual(
      receipts.map(() => BLOCK_HEIGHT),
    )
    expect(
      chain.accepted.map(({ body }) =>
        body.messages.map(({ typeUrl }) => typeUrl),
      ),
    ).toEqual([
      ['/injective.wasmx.v1.MsgExecuteContractCompat'],
      ['/cosmwasm.wasm.v1.MsgExecuteContract'],
      ['/cosmwasm.wasm.v1.MsgInstantiateContract'],
      ['/cosmwasm.wasm.v1.MsgMigrateContract'],
    ])
  })

  it('resolves with a handle once accepted', async () => {
    const chain = createTestChain()
    const handle = await execute(chain.connect(), run, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expect(chain.methods()).toEqual(['Account', 'BroadcastTx'])
    expect(await handle.waitForInclusion()).toMatchObject({
      txHash: handle.txHash,
      height: BLOCK_HEIGHT,
    })
  })

  it('rejects bad input before asking the signer or the node', async () => {
    const { calls, connect } = createTestChain()
    const context = connect({
      type: 'digest',
      getAccount: () => expect.unreachable(),
      signDigest: () => expect.unreachable(),
    } satisfies Signer)
    const other = { sender: ADMIN }
    const badOptions = { timeout: 0 }
    const errors = await Promise.all([
      catchError(() => execute(context, { ...run, ...other })),
      catchError(() => instantiate(context, { ...create, ...other })),
      catchError(() => migrate(context, { ...upgrade, ...other })),
      catchError(() => execute(context, run, badOptions)),
      catchError(() => instantiate(context, create, badOptions)),
      catchError(() => migrate(context, upgrade, badOptions)),
      catchError(() => execute(context, { ...run, contract: 'nope' })),
    ])

    expect(errors.every(ExecuteError.isError)).toBe(true)
    expect(errors.flatMap(pathOf)).toEqual([
      ...Array.from({ length: 3 }, () => 'sender'),
      ...Array.from({ length: 3 }, () => 'timeout'),
      'contract',
    ])
    expect(calls).toEqual([])
  })
})

describe('wasm', () => {
  const READ_ACTIONS = [
    'fetchContractInfo',
    'fetchRawContractState',
    'fetchSmartContractState',
    'prepareExecute',
    'prepareInstantiate',
    'prepareMigrate',
  ]

  it('can query and prepare but not write without a signer', async () => {
    const { reader } = createTestChain({
      SmartContractState: () => ({ data: utf8ToBytes('{"count":1}') }),
    })
    const scope = wasm()(reader)
    const state = await scope.wasm.fetchSmartContractState<{ count: number }>({
      contract: CONTRACT,
      query: { count: {} },
    })

    expect(Object.keys(scope)).toEqual(['wasm'])
    expect(Object.keys(scope.wasm).sort()).toEqual(READ_ACTIONS)
    expect(state.count).toBe(1)
  })

  it('writes with a signer', async () => {
    const chain = createTestChain()
    const scope = wasm()(chain.connect())
    const request = { contract: CONTRACT, msg: {} }
    const receipt = await scope.wasm.execute(request, FIXED_TX)
    const handle = await scope.wasm.execute(request, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expectTypeOf(receipt).toEqualTypeOf<TxReceipt>()
    expectTypeOf(handle).toEqualTypeOf<BroadcastHandle>()
    expect(Object.keys(scope.wasm).sort()).toEqual(
      [...READ_ACTIONS, 'execute', 'instantiate', 'migrate'].sort(),
    )
    expect(chain.accepted.map(({ hash }) => hash)).toEqual([
      receipt.txHash,
      handle.txHash,
    ])
  })
})
