import { bech32 } from '@scure/base'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import { it, expect, describe, expectTypeOf } from 'vitest'
import { MsgWithdrawDelegatorReward } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/distribution/v1beta1/tx_pb'
import {
  MsgDelegate,
  MsgUndelegate,
  MsgBeginRedelegate,
  MsgCancelUnbondingDelegation,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/tx_pb'
import {
  signer,
  FIXED_TX,
  catchError,
  BLOCK_HEIGHT,
  createTestChain,
} from '../testing.js'
import {
  hashTypedData,
  ethToInjective,
  injectiveToEth,
  buildEip712V1TypedData,
} from '../../encoding/index.js'
import {
  ValidationError,
  GrpcTransportError,
  HttpTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import {
  staking,
  delegate,
  undelegate,
  redelegate,
  BondStatus,
  fetchRewards,
  DelegateError,
  fetchValidator,
  listValidators,
  fetchDelegation,
  listDelegations,
  prepareDelegate,
  cancelUnbonding,
  withdrawRewards,
  listRedelegations,
  prepareUndelegate,
  prepareRedelegate,
  FetchRewardsError,
  FetchValidatorError,
  FetchDelegationError,
  prepareCancelUnbonding,
  prepareWithdrawRewards,
  listUnbondingDelegations,
} from './index.js'
import type {
  Signer,
  TxReceipt,
  EncodedMsg,
  BroadcastHandle,
} from '../../types/index.js'

const validatorAddress = (byte: number, length = 20) =>
  bech32.encode('injvaloper', bech32.toWords(new Uint8Array(length).fill(byte)))

const { address: DELEGATOR } = await signer.getAccount()
const OTHER = ethToInjective(`0x${'22'.repeat(20)}`)
const VALIDATOR = validatorAddress(1)
const DST_VALIDATOR = validatorAddress(2)
const DATE = new Date('2026-01-02T03:04:05.000Z')
const TIMESTAMP = { seconds: BigInt(DATE.getTime() / 1_000), nanos: 0 }

const VALIDATOR_PROTO = {
  operatorAddress: VALIDATOR,
  jailed: false,
  status: 3,
  tokens: '1500000000000000000',
  delegatorShares: '1500000000000000000500000000000000000',
  description: {
    moniker: 'Node',
    identity: 'ABC',
    website: 'https://example.com',
    securityContact: 'security@example.com',
    details: 'A validator',
  },
  unbondingHeight: 5n,
  unbondingTime: TIMESTAMP,
  commission: {
    commissionRates: {
      rate: '50000000000000000',
      maxRate: '1000000000000000000',
      maxChangeRate: '10000000000000000',
    },
    updateTime: TIMESTAMP,
  },
  minSelfDelegation: '1',
}

const delegationProto = (validator: string) => ({
  delegation: {
    delegatorAddress: DELEGATOR,
    validatorAddress: validator,
    shares: '2500000000000000000',
  },
  balance: { denom: 'inj', amount: '2' },
})

const DELEGATION = {
  delegator: DELEGATOR,
  validator: VALIDATOR,
  shares: '2.5',
  balance: 2n,
}

const redelegationProto = (source: string, destination: string) => ({
  redelegation: {
    delegatorAddress: DELEGATOR,
    validatorSrcAddress: source,
    validatorDstAddress: destination,
  },
  entries: [
    {
      redelegationEntry: {
        creationHeight: 9n,
        completionTime: TIMESTAMP,
        initialBalance: '100',
        sharesDst: '100500000000000000000',
      },
      balance: '99',
    },
  ],
})

const v1Params = (msg: EncodedMsg) => ({
  msgs: [msg],
  chainId: 'injective-1',
  sequence: 0n,
  accountNumber: 1n,
  typedDataChainId: 1,
  fee: { gas: 1n, amount: [] },
})

const pathOf = (error: unknown) =>
  (error as ValidationError).issues.map(({ path }) => path)

describe('fetchValidator', () => {
  it('keeps tokens in base units and unscales the decimals', async () => {
    const { calls, reader } = createTestChain({
      Validator: () => ({ validator: VALIDATOR_PROTO }),
    })

    expect(await fetchValidator(reader, { validator: VALIDATOR })).toEqual({
      address: VALIDATOR,
      status: BondStatus.bonded,
      jailed: false,
      tokens: 1_500_000_000_000_000_000n,
      delegatorShares: '1500000000000000000.5',
      description: VALIDATOR_PROTO.description,
      commission: {
        rate: '0.05',
        maxRate: '1',
        maxChangeRate: '0.01',
        updateTime: DATE,
      },
      minSelfDelegation: 1n,
      unbondingHeight: 5n,
      unbondingTime: DATE,
    })
    expect(calls[0]!.request).toEqual({ validatorAddr: VALIDATOR })
  })

  it.each([
    [0, 'unspecified'],
    [1, 'unbonded'],
    [2, 'unbonding'],
    [3, 'bonded'],
    [9, 'unspecified'],
  ])('maps the status %d to %s', async (status, expected) => {
    const { reader } = createTestChain({
      Validator: () => ({ validator: { ...VALIDATOR_PROTO, status } }),
    })
    const validator = await fetchValidator(reader, { validator: VALIDATOR })

    expect(validator.status).toBe(expected)
  })

  it.each([
    ['an account', DELEGATOR],
    ['an EVM address', injectiveToEth(DELEGATOR)],
    ['another prefix', VALIDATOR.replace('inj', 'cosmos')],
    ['a wrong checksum', `${VALIDATOR.slice(0, -1)}b`],
    ['a wrong length', validatorAddress(1, 19)],
    ['nothing', ''],
  ])('rejects %s without a request', async (_case, validator) => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() => fetchValidator(reader, { validator }))

    expect(error).toBeInstanceOf(ValidationError)
    expect((error as ValidationError).issues).toEqual([
      {
        path: 'validator',
        message: `Invalid validator address: ${validator}`,
      },
    ])
    expect(calls).toEqual([])
  })

  it('accepts an uppercase address, as the chain does', async () => {
    const { calls, reader } = createTestChain({
      Validator: () => ({ validator: VALIDATOR_PROTO }),
    })

    await fetchValidator(reader, { validator: VALIDATOR.toUpperCase() })

    expect(calls[0]!.request).toEqual({ validatorAddr: VALIDATOR })
  })

  it('is NOT_FOUND when there is no such validator', async () => {
    const { reader } = createTestChain({ Validator: () => ({}) })
    const error = await catchError(() =>
      fetchValidator(reader, { validator: VALIDATOR }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('listValidators', () => {
  const createChain = () =>
    createTestChain({
      Validators: ({ pagination }) =>
        pagination.key.length > 0
          ? { validators: [VALIDATOR_PROTO] }
          : {
              validators: [VALIDATOR_PROTO],
              pagination: { nextKey: new Uint8Array([7]) },
            },
    })

  it('iterates over every page of a status', async () => {
    const { calls, reader } = createChain()
    const addresses: string[] = []

    for await (const { items } of listValidators(reader, {
      status: 'bonded',
      limit: 1,
    })) {
      addresses.push(...items.map(({ address }) => address))
    }

    expect(addresses).toEqual([VALIDATOR, VALIDATOR])
    expect(calls.map(({ request }) => request)).toMatchObject([
      { status: 'BOND_STATUS_BONDED', pagination: { limit: 1n } },
      {
        status: 'BOND_STATUS_BONDED',
        pagination: { key: new Uint8Array([7]) },
      },
    ])
  })

  it('lists every status by default', async () => {
    const { calls, reader } = createChain()

    await listValidators(reader).firstPage()

    expect(calls[0]!.request).toMatchObject({ status: '' })
  })

  it('rejects the cursor of another status', async () => {
    const { reader } = createChain()
    const { nextCursor: cursor } = await listValidators(reader).firstPage()

    expect(() => listValidators(reader, { status: 'bonded', cursor })).toThrow(
      'different query',
    )
  })

  it('rejects a status that no validator has', () => {
    expect(() =>
      listValidators(createChain().reader, {
        // @ts-expect-error the node rejects it
        status: 'unspecified',
      }),
    ).toThrow(ValidationError)
  })
})

describe('delegations', () => {
  it('fetches a delegation', async () => {
    const { calls, reader } = createTestChain({
      Delegation: () => ({ delegationResponse: delegationProto(VALIDATOR) }),
    })

    expect(
      await fetchDelegation(reader, {
        delegator: injectiveToEth(DELEGATOR),
        validator: VALIDATOR,
      }),
    ).toEqual(DELEGATION)
    expect(calls[0]!.request).toEqual({
      delegatorAddr: DELEGATOR,
      validatorAddr: VALIDATOR,
    })
  })

  it('is undefined when nothing is staked', async () => {
    const { reader } = createTestChain({
      Delegation: () => {
        throw new RpcError('delegation not found', 'NOT_FOUND')
      },
    })

    expect(
      await fetchDelegation(reader, {
        delegator: DELEGATOR,
        validator: VALIDATOR,
      }),
    ).toBeUndefined()
  })

  it('does not take a 404 of the HTTP server for nothing staked', async () => {
    const { reader } = createTestChain({
      Delegation: () => {
        throw Object.assign(new RpcError('Not Found', 'NOT_FOUND'), {
          cause: new HttpTransportError('Not Found', { status: 404 }),
        })
      },
    })
    const error = await catchError(() =>
      fetchDelegation(reader, { delegator: DELEGATOR, validator: VALIDATOR }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ code: 'NOT_FOUND', status: 404 })
  })

  it('does not hide other failures', async () => {
    const request = { delegator: DELEGATOR, validator: VALIDATOR }
    const failing = createTestChain({
      Delegation: () => {
        throw new RpcError('boom', 'INTERNAL')
      },
    })
    const incomplete = createTestChain({
      Delegation: () => ({ delegationResponse: {} }),
    })
    const errors = [
      await catchError(() => fetchDelegation(failing.reader, request)),
      await catchError(() => fetchDelegation(incomplete.reader, request)),
    ]

    expect(errors[0]).toMatchObject({ code: 'INTERNAL' })
    expect(errors[1]).toBeInstanceOf(UnexpectedResponseError)
    expect(errors.every(FetchDelegationError.isError)).toBe(true)
  })

  it('lists the delegations of an account', async () => {
    const { calls, reader } = createTestChain({
      DelegatorDelegations: () => ({
        delegationResponses: [delegationProto(VALIDATOR)],
      }),
    })
    const { items } = await listDelegations(reader, {
      delegator: injectiveToEth(DELEGATOR),
      reverse: true,
    }).firstPage()

    expect(items).toEqual([DELEGATION])
    expect(calls[0]!.request).toMatchObject({
      delegatorAddr: DELEGATOR,
      pagination: { reverse: true },
    })
  })

  it('lists what is unbonding', async () => {
    const { calls, reader } = createTestChain({
      DelegatorUnbondingDelegations: () => ({
        unbondingResponses: [
          {
            delegatorAddress: DELEGATOR,
            validatorAddress: VALIDATOR,
            entries: [
              {
                creationHeight: 9n,
                completionTime: TIMESTAMP,
                initialBalance: '100',
                balance: '60',
              },
            ],
          },
        ],
      }),
    })
    const { items } = await listUnbondingDelegations(reader, {
      delegator: DELEGATOR,
    }).firstPage()

    expect(items).toEqual([
      {
        delegator: DELEGATOR,
        validator: VALIDATOR,
        entries: [
          {
            creationHeight: 9n,
            completionTime: DATE,
            initialBalance: 100n,
            balance: 60n,
          },
        ],
      },
    ])
    expect(calls[0]!.request).toMatchObject({ delegatorAddr: DELEGATOR })
  })
})

describe('listRedelegations', () => {
  const THIRD = validatorAddress(3)
  const createChain = () =>
    createTestChain({
      Redelegations: () => ({
        redelegationResponses: [
          redelegationProto(VALIDATOR, DST_VALIDATOR),
          redelegationProto(VALIDATOR, THIRD),
          redelegationProto(THIRD, DST_VALIDATOR),
        ],
      }),
    })

  it('returns the redelegations of an account', async () => {
    const { reader } = createChain()
    const { items } = await listRedelegations(reader, {
      delegator: DELEGATOR,
    }).firstPage()

    expect(items).toHaveLength(3)
    expect(items[0]).toEqual({
      delegator: DELEGATOR,
      srcValidator: VALIDATOR,
      dstValidator: DST_VALIDATOR,
      entries: [
        {
          creationHeight: 9n,
          completionTime: DATE,
          initialBalance: 100n,
          balance: 99n,
          dstShares: '100.5',
        },
      ],
    })
  })

  it.each([
    [{ srcValidator: VALIDATOR }, 2],
    [{ dstValidator: DST_VALIDATOR }, 2],
    [{ srcValidator: VALIDATOR, dstValidator: DST_VALIDATOR }, 1],
    [{ srcValidator: DST_VALIDATOR, dstValidator: VALIDATOR }, 0],
  ])('filters by %o, which the node does not', async (filter, count) => {
    const { calls, reader } = createChain()
    const { items } = await listRedelegations(reader, {
      delegator: DELEGATOR,
      ...filter,
    }).firstPage()

    expect(items).toHaveLength(count)
    expect(items).toEqual(
      items.map((item) => expect.objectContaining({ ...item, ...filter })),
    )
    expect(calls[0]!.request).toMatchObject({
      delegatorAddr: DELEGATOR,
      srcValidatorAddr: '',
      dstValidatorAddr: '',
    })
  })
})

describe('fetchRewards', () => {
  const INJ = { denom: 'inj', amount: '123456789000000000000000' }
  const TOKEN = { denom: 'peggy0xabc', amount: '1' }
  const REWARDS = [
    { denom: 'inj', baseAmount: '123456.789' },
    { denom: 'peggy0xabc', baseAmount: '0.000000000000000001' },
  ]

  it('fetches the rewards from every validator', async () => {
    const chain = createTestChain({
      DelegationTotalRewards: () => ({
        total: [INJ, TOKEN],
        rewards: [
          { validatorAddress: VALIDATOR, reward: [INJ, TOKEN] },
          { validatorAddress: DST_VALIDATOR, reward: [] },
        ],
      }),
    })

    expect(await fetchRewards(chain.reader, { delegator: DELEGATOR })).toEqual({
      total: REWARDS,
      byValidator: [
        { validator: VALIDATOR, rewards: REWARDS },
        { validator: DST_VALIDATOR, rewards: [] },
      ],
    })
    expect(chain.methods()).toEqual(['DelegationTotalRewards'])
  })

  it('has the same shape for one validator', async () => {
    const { calls, reader } = createTestChain({
      DelegationRewards: () => ({ rewards: [INJ, TOKEN] }),
    })

    expect(
      await fetchRewards(reader, {
        delegator: injectiveToEth(DELEGATOR),
        validator: VALIDATOR,
      }),
    ).toEqual({
      total: REWARDS,
      byValidator: [{ validator: VALIDATOR, rewards: REWARDS }],
    })
    expect(calls).toEqual([
      {
        method: 'DelegationRewards',
        request: { delegatorAddress: DELEGATOR, validatorAddress: VALIDATOR },
      },
    ])
  })
})

describe('responses that can not be read', () => {
  const request = { delegator: DELEGATOR, validator: VALIDATOR }
  const malformed = '1.5'
  const { delegation } = delegationProto(VALIDATOR)
  const [redelegation] = [redelegationProto(VALIDATOR, DST_VALIDATOR)]
  const entry = { initialBalance: malformed, balance: '1' }

  it.each([
    [
      'Validator',
      { validator: { ...VALIDATOR_PROTO, tokens: malformed } },
      fetchValidator,
    ],
    [
      'Validator',
      { validator: { ...VALIDATOR_PROTO, delegatorShares: malformed } },
      fetchValidator,
    ],
    [
      'DelegationRewards',
      { rewards: [{ denom: 'inj', amount: malformed }] },
      fetchRewards,
    ],
    [
      'Delegation',
      {
        delegationResponse: {
          delegation,
          balance: { denom: 'inj', amount: malformed },
        },
      },
      fetchDelegation,
    ],
    [
      'DelegatorUnbondingDelegations',
      { unbondingResponses: [{ entries: [entry] }] },
      (...[reader, { delegator }]: Parameters<typeof fetchDelegation>) =>
        listUnbondingDelegations(reader, { delegator }).firstPage(),
    ],
    [
      'Redelegations',
      {
        redelegationResponses: [
          {
            ...redelegation,
            entries: [{ redelegationEntry: entry, balance: '1' }],
          },
        ],
      },
      (...[reader, { delegator }]: Parameters<typeof fetchDelegation>) =>
        listRedelegations(reader, { delegator }).firstPage(),
    ],
  ])('are an UnexpectedResponseError: %s', async (method, response, run) => {
    const { reader } = createTestChain({ [method]: () => response })
    const error = await catchError(() => run(reader, request))

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(error).toHaveProperty('cause')
  })

  it('are part of the errors of the actions', () => {
    const error = new UnexpectedResponseError('Unexpected')

    expect(FetchRewardsError.isError(error)).toBe(true)
    expect(FetchValidatorError.isError(error)).toBe(true)
    expect(FetchDelegationError.isError(error)).toBe(true)
  })
})

describe('prepare', () => {
  const amount = { denom: 'inj', amount: '1500000000000000000' }
  const request = {
    delegator: injectiveToEth(DELEGATOR),
    validator: VALIDATOR,
    amount: '1.5',
  }
  const json = {
    delegator_address: DELEGATOR,
    validator_address: VALIDATOR,
    amount,
  }
  const proto = {
    delegatorAddress: DELEGATOR,
    validatorAddress: VALIDATOR,
    amount,
  }
  const { reader } = createTestChain()

  it.each([
    {
      aminoType: 'cosmos-sdk/MsgDelegate',
      typeUrl: '/cosmos.staking.v1beta1.MsgDelegate',
      decode: (bytes: Uint8Array): object => MsgDelegate.fromBinary(bytes),
      prepare: () => prepareDelegate(reader, request),
      proto,
      json,
    },
    {
      aminoType: 'cosmos-sdk/MsgUndelegate',
      typeUrl: '/cosmos.staking.v1beta1.MsgUndelegate',
      decode: (bytes: Uint8Array): object => MsgUndelegate.fromBinary(bytes),
      prepare: () => prepareUndelegate(reader, request),
      proto,
      json,
    },
    {
      aminoType: 'cosmos-sdk/MsgBeginRedelegate',
      typeUrl: '/cosmos.staking.v1beta1.MsgBeginRedelegate',
      decode: (bytes: Uint8Array): object =>
        MsgBeginRedelegate.fromBinary(bytes),
      prepare: () =>
        prepareRedelegate(reader, {
          delegator: DELEGATOR,
          srcValidator: VALIDATOR,
          dstValidator: DST_VALIDATOR,
          amount: '1.5',
        }),
      proto: {
        delegatorAddress: DELEGATOR,
        validatorSrcAddress: VALIDATOR,
        validatorDstAddress: DST_VALIDATOR,
        amount,
      },
      json: {
        delegator_address: DELEGATOR,
        validator_src_address: VALIDATOR,
        validator_dst_address: DST_VALIDATOR,
        amount,
      },
    },
    {
      aminoType: 'cosmos-sdk/MsgCancelUnbondingDelegation',
      typeUrl: '/cosmos.staking.v1beta1.MsgCancelUnbondingDelegation',
      decode: (bytes: Uint8Array): object =>
        MsgCancelUnbondingDelegation.fromBinary(bytes),
      prepare: () =>
        prepareCancelUnbonding(reader, { ...request, creationHeight: 9n }),
      proto: { ...proto, creationHeight: 9n },
      json: { ...json, creation_height: '9' },
    },
    {
      // The chain registered the Amino name with another spelling.
      aminoType: 'cosmos-sdk/MsgWithdrawDelegationReward',
      typeUrl: '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
      decode: (bytes: Uint8Array): object =>
        MsgWithdrawDelegatorReward.fromBinary(bytes),
      prepare: () =>
        prepareWithdrawRewards(reader, {
          delegator: DELEGATOR,
          validator: VALIDATOR,
        }),
      proto: { delegatorAddress: DELEGATOR, validatorAddress: VALIDATOR },
      json: { delegator_address: DELEGATOR, validator_address: VALIDATOR },
    },
  ])('encodes $typeUrl for every way of signing', async (expected) => {
    const msg = await expected.prepare()

    expect(msg.typeUrl).toBe(expected.typeUrl)
    expect(expected.decode(msg.value)).toEqual(expected.proto)
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({ '@type': expected.typeUrl, ...expected.json }),
    )
    expect(msg.toAmino!()).toEqual({
      type: expected.aminoType,
      value: expected.json,
    })
  })

  it('hashes the EIP-712 V1 of cancelling an unbonding like the chain', async () => {
    const msg = await prepareCancelUnbonding(reader, {
      ...request,
      creationHeight: 9n,
    })
    const typedData = buildEip712V1TypedData(v1Params(msg))

    expect(typedData.types.MsgValue).toContainEqual({
      name: 'creation_height',
      type: 'int64',
    })
    expect(Buffer.from(hashTypedData(typedData)).toString('hex')).toBe(
      '5a4ce2d58323fa36b4da9a1198485aa9116be4a5198c813b8039caea97a176e4',
    )
  })

  it.each([
    ['INJ', { amount: '1.5' }, '1500000000000000000'],
    ['a bigint', { amount: 25n }, '25'],
    ['raw', { amount: '25', raw: true }, '25'],
  ])('reads the amount as %s', async (_case, stake, expected) => {
    const msg = await prepareDelegate(reader, { ...request, ...stake })

    expect(MsgDelegate.fromBinary(msg.value).amount).toEqual({
      denom: 'inj',
      amount: expected,
    })
  })

  it.each([
    { amount: 0n },
    { amount: -1n },
    { amount: '0' },
    { amount: '-1' },
    { amount: '1e18' },
    { amount: '1.5', raw: true },
    { amount: '0.0000000000000000001' },
  ])('rejects the amount $amount', async (stake) => {
    const input = { ...request, ...stake }
    const errors = await Promise.all([
      catchError(() => prepareDelegate(reader, input)),
      catchError(() => prepareUndelegate(reader, input)),
      catchError(() =>
        prepareCancelUnbonding(reader, { ...input, creationHeight: 1n }),
      ),
      catchError(() =>
        prepareRedelegate(reader, {
          ...input,
          srcValidator: VALIDATOR,
          dstValidator: DST_VALIDATOR,
        }),
      ),
    ])

    expect(errors.map(pathOf)).toEqual(errors.map(() => ['amount']))
  })

  it.each([0n, -1n, 2n ** 63n])(
    'rejects the creation height %d',
    async (creationHeight) => {
      const error = await catchError(() =>
        prepareCancelUnbonding(reader, { ...request, creationHeight }),
      )

      expect(error).toBeInstanceOf(ValidationError)
      expect(pathOf(error)).toEqual(['creationHeight'])
    },
  )

  it('defaults to the address of the signer', async () => {
    const input = { validator: VALIDATOR }
    const chain = createTestChain()
    const msg = await prepareWithdrawRewards(chain.connect(), input)
    const error = await catchError(() =>
      prepareWithdrawRewards(chain.reader, input),
    )

    expect(
      MsgWithdrawDelegatorReward.fromBinary(msg.value).delegatorAddress,
    ).toBe(DELEGATOR)
    expect(error).toBeInstanceOf(ValidationError)
    expect(pathOf(error)).toEqual(['delegator'])
  })
})

describe('writes', () => {
  const stake = { validator: VALIDATOR, amount: '1' }
  const move = {
    srcValidator: VALIDATOR,
    dstValidator: DST_VALIDATOR,
    amount: '1',
  }
  const cancel = { ...stake, creationHeight: 9n }
  const claim = { validator: VALIDATOR }

  it('sends one message each', async () => {
    const chain = createTestChain()
    const context = chain.connect()
    const receipts = [
      await delegate(context, stake, FIXED_TX),
      await undelegate(context, stake, FIXED_TX),
      await redelegate(context, move, FIXED_TX),
      await cancelUnbonding(context, cancel, FIXED_TX),
      await withdrawRewards(context, claim, FIXED_TX),
    ]

    expect(receipts.map(({ height }) => height)).toEqual(
      receipts.map(() => BLOCK_HEIGHT),
    )
    expect(
      chain.accepted.map(({ body }) =>
        body.messages.map(({ typeUrl }) => typeUrl),
      ),
    ).toEqual([
      ['/cosmos.staking.v1beta1.MsgDelegate'],
      ['/cosmos.staking.v1beta1.MsgUndelegate'],
      ['/cosmos.staking.v1beta1.MsgBeginRedelegate'],
      ['/cosmos.staking.v1beta1.MsgCancelUnbondingDelegation'],
      ['/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward'],
    ])
  })

  it('resolves with a handle once accepted', async () => {
    const chain = createTestChain()
    const handle = await delegate(chain.connect(), stake, {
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
    const other = { delegator: OTHER }
    const badOptions = { timeout: 0 }
    const errors = await Promise.all([
      catchError(() => delegate(context, { ...stake, ...other })),
      catchError(() => undelegate(context, { ...stake, ...other })),
      catchError(() => redelegate(context, { ...move, ...other })),
      catchError(() => cancelUnbonding(context, { ...cancel, ...other })),
      catchError(() => withdrawRewards(context, { ...claim, ...other })),
      catchError(() => delegate(context, stake, badOptions)),
      catchError(() => undelegate(context, stake, badOptions)),
      catchError(() => redelegate(context, move, badOptions)),
      catchError(() => cancelUnbonding(context, cancel, badOptions)),
      catchError(() => withdrawRewards(context, claim, badOptions)),
      catchError(() => delegate(context, { ...stake, validator: DELEGATOR })),
      catchError(() => delegate(context, { ...stake, amount: '0' })),
      catchError(() =>
        delegate(context, { ...stake, amount: '0.0000000000000000001' }),
      ),
    ])

    expect(errors.every(DelegateError.isError)).toBe(true)
    expect(errors.flatMap(pathOf)).toEqual([
      ...Array.from({ length: 5 }, () => 'delegator'),
      ...Array.from({ length: 5 }, () => 'timeout'),
      'validator',
      'amount',
      'amount',
    ])
    expect(calls).toEqual([])
  })
})

describe('staking', () => {
  const READ_ACTIONS = [
    'fetchDelegation',
    'fetchRewards',
    'fetchValidator',
    'listDelegations',
    'listRedelegations',
    'listUnbondingDelegations',
    'listValidators',
    'prepareCancelUnbonding',
    'prepareDelegate',
    'prepareRedelegate',
    'prepareUndelegate',
    'prepareWithdrawRewards',
  ]
  const WRITE_ACTIONS = [
    'cancelUnbonding',
    'delegate',
    'redelegate',
    'undelegate',
    'withdrawRewards',
  ]

  it('can prepare but not write without a signer', async () => {
    const scope = staking()(createTestChain().reader)
    const msg = await scope.staking.prepareDelegate({
      delegator: DELEGATOR,
      validator: VALIDATOR,
      amount: '1',
    })

    expect(Object.keys(scope)).toEqual(['staking'])
    expect(Object.keys(scope.staking).sort()).toEqual(READ_ACTIONS)
    expect(msg.typeUrl).toBe('/cosmos.staking.v1beta1.MsgDelegate')
  })

  it('writes with a signer', async () => {
    const chain = createTestChain()
    const scope = staking()(chain.connect())
    const request = { validator: VALIDATOR, amount: '1' }
    const receipt = await scope.staking.delegate(request, FIXED_TX)
    const handle = await scope.staking.undelegate(request, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expectTypeOf(receipt).toEqualTypeOf<TxReceipt>()
    expectTypeOf(handle).toEqualTypeOf<BroadcastHandle>()
    expect(Object.keys(scope.staking).sort()).toEqual(
      [...READ_ACTIONS, ...WRITE_ACTIONS].sort(),
    )
    expect(chain.accepted.map(({ hash }) => hash)).toEqual([
      receipt.txHash,
      handle.txHash,
    ])
  })
})
