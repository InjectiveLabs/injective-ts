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
    const relayed = forkNetwork(mainnet, {
      endpoints: { broadcast: 'https://relay.test' },
    })
    const { endpoints } = forkNetwork(relayed, {
      endpoints: { web3Gateway: null, broadcast: null, rest: null, ws: null },
    })

    expect(Object.keys(endpoints).sort()).toEqual(['grpc', 'indexer'])
    expect(relayed.endpoints.broadcast).toBe('https://relay.test')
    expect(mainnet.endpoints.web3Gateway).toBeDefined()

    // @ts-expect-error every client needs it
    forkNetwork(mainnet, { endpoints: { grpc: null } })
  })
})
