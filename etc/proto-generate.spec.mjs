import { describe, expect, it } from 'vitest'
import { findPackage } from '../protoV2/packages.mjs'
import { goSource, parseGoMod } from '../protoV2/scripts/generate.mjs'

// The core dependencies' lines in injective-core v1.21.0's go.mod.
const goMod = () =>
  parseGoMod(`module github.com/InjectiveLabs/injective-core

require (
	github.com/CosmWasm/wasmd v0.54.10
	github.com/cometbft/cometbft v1.0.1
	github.com/cosmos/cosmos-sdk v0.50.15
	github.com/cosmos/gogoproto v1.7.2
	github.com/cosmos/ibc-apps/middleware/packet-forward-middleware/v8 v8.2.0
	github.com/cosmos/ibc-go/v8 v8.7.0
	github.com/cosmos/ics23/go v0.11.0
)

replace (
	github.com/CosmWasm/wasmd => github.com/InjectiveLabs/wasmd v0.54.12-inj.1
	github.com/cometbft/cometbft => github.com/InjectiveLabs/cometbft v1.0.1-inj.11
	github.com/cosmos/cosmos-sdk => github.com/InjectiveLabs/cosmos-sdk v0.50.15-inj.4
	github.com/cosmos/gogoproto => github.com/InjectiveLabs/gogoproto v1.7.2-inj.2
	github.com/cosmos/ibc-apps/middleware/packet-forward-middleware/v8 => github.com/InjectiveLabs/ibc-apps/middleware/packet-forward-middleware/v8 v8.2.0-inj.5
	github.com/cosmos/ibc-go/v8 => github.com/InjectiveLabs/ibc-go/v8 v8.7.0-inj.5
)
`)

describe('goSource', () => {
  it('clones every core dependency at the fork and tag go.mod resolves it to', () => {
    const resolved = findPackage('core')
      .sources.filter((s) => s.go)
      .map((s) => goSource(goMod(), s.go.module))

    expect(resolved).toEqual([
      { repo: 'InjectiveLabs/cosmos-sdk', ref: 'v0.50.15-inj.4' },
      { repo: 'InjectiveLabs/wasmd', ref: 'v0.54.12-inj.1' },
      { repo: 'InjectiveLabs/ibc-go', ref: 'v8.7.0-inj.5' },
      { repo: 'InjectiveLabs/gogoproto', ref: 'v1.7.2-inj.2' },
      { repo: 'InjectiveLabs/cometbft', ref: 'v1.0.1-inj.11' },
      // Not replaced: the require line, in a subdirectory module.
      { repo: 'cosmos/ics23', ref: 'go/v0.11.0' },
      {
        repo: 'InjectiveLabs/ibc-apps',
        ref: 'middleware/packet-forward-middleware/v8.2.0-inj.5',
      },
    ])
  })

  it('applies a version-specific replace only to that required version', () => {
    const versioned = (required, replaced) =>
      goSource(
        parseGoMod(
          `require github.com/cosmos/cosmos-sdk ${required}\nreplace github.com/cosmos/cosmos-sdk ${replaced} => github.com/InjectiveLabs/cosmos-sdk v0.50.16-inj.1`,
        ),
        'github.com/cosmos/cosmos-sdk',
      )

    expect(versioned('v0.50.16', 'v0.50.16')).toEqual({
      repo: 'InjectiveLabs/cosmos-sdk',
      ref: 'v0.50.16-inj.1',
    })
    expect(versioned('v0.50.14', 'v0.50.16')).toEqual({
      repo: 'cosmos/cosmos-sdk',
      ref: 'v0.50.14',
    })
  })

  it('stops when go.mod does not have the module (a new major version)', () => {
    expect(() => goSource(goMod(), 'github.com/cosmos/ibc-go/v10')).toThrow(
      /github\.com\/cosmos\/ibc-go\/v10 is not in injective-core's go\.mod: update its go\.module/,
    )
  })
})
