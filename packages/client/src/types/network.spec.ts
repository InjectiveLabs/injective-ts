import { it, expect, describe } from 'vitest'
import { mainnet, forkNetwork } from './index.js'

describe('forkNetwork', () => {
  it('replaces what is given and keeps the rest', () => {
    const grpc = 'https://node.test'

    expect(
      forkNetwork(mainnet, {
        name: 'private',
        chainId: undefined,
        endpoints: { grpc, indexer: undefined },
      }),
    ).toEqual({
      ...mainnet,
      name: 'private',
      endpoints: { ...mainnet.endpoints, grpc },
    })
  })

  it('removes the optional endpoints that are null', () => {
    const { endpoints } = forkNetwork(mainnet, {
      endpoints: { web3Gateway: null, rest: null, ws: null },
    })

    expect(Object.keys(endpoints).sort()).toEqual(['grpc', 'indexer'])
    expect(mainnet.endpoints.web3Gateway).toBeDefined()

    // @ts-expect-error every client needs it
    forkNetwork(mainnet, { endpoints: { grpc: null } })
  })
})
