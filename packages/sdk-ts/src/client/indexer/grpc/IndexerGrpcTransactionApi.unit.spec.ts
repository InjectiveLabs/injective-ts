import { vi } from 'vitest'
import { IndexerGrpcTransactionApi } from './IndexerGrpcTransactionApi.js'
import type { EvmChainId } from '@injectivelabs/ts-types'
import type * as InjectiveExchangeRpcPb from '@injectivelabs/indexer-proto-ts-v2/generated/injective_exchange_rpc_pb'

const baseArgs = {
  address: '0x0000000000000000000000000000000000000001',
  chainId: 1 as EvmChainId,
  message: { '@type': '/cosmos.bank.v1beta1.MsgSend' },
}

const capturePrepareTxRequest = async (
  args: Partial<Parameters<IndexerGrpcTransactionApi['prepareTxRequest']>[0]>,
) => {
  const api = new IndexerGrpcTransactionApi('https://indexer.example.test')
  const executeGrpcCall = vi
    .spyOn(api as any, 'executeGrpcCall')
    .mockResolvedValue({})

  await api.prepareTxRequest({ ...baseArgs, ...args })

  return executeGrpcCall.mock
    .calls[0][0] as InjectiveExchangeRpcPb.PrepareTxRequest
}

describe('IndexerGrpcTransactionApi.prepareTxRequest', () => {
  it('leaves account details, skipSimulation and delegateFee unset by default', async () => {
    const request = await capturePrepareTxRequest({})

    expect(request.sequence).toBe(0n)
    expect(request.accountNumber).toBe(0n)
    expect(request.skipSimulation).toBe(false)
    expect(request.fee?.gas).toBe(0n)
    expect(request.fee?.delegateFee).toBe(false)
  })

  it('sends the sequence and account number from account details', async () => {
    const request = await capturePrepareTxRequest({
      accountDetails: { sequence: 7, accountNumber: 3 },
    })

    expect(request.sequence).toBe(7n)
    expect(request.accountNumber).toBe(3n)
  })

  it('sends the gas limit with skipSimulation, even when estimateGas is on', async () => {
    const request = await capturePrepareTxRequest({
      gasLimit: 150_000,
      estimateGas: true,
      skipSimulation: true,
    })

    expect(request.skipSimulation).toBe(true)
    expect(request.fee?.gas).toBe(150_000n)
  })

  it('requires fee delegation when delegateFee is set', async () => {
    const request = await capturePrepareTxRequest({ delegateFee: true })

    expect(request.fee?.delegateFee).toBe(true)
  })
})
