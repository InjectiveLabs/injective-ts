# 🌟 Injective's TypeScript Monorepo

[![Documentation](https://img.shields.io/static/v1?label=Documentation&message=Documentation&color=blue)](https://docs.ts.injective.network/)

_Access Limitless DeFi Markets with Zero Barriers._

`injective-ts` is a TypeScript monorepo that contains packages which can be used to interact with Injective from a Node.js or browser environments and which provide simple abstractions over core data structures, serialization, key management, and API request generation, etc. The packages can be found in the `packages` folder and each package is a `npm` module that is published on the `npm` registry.

Learn more on our [Docs](https://docs.ts.injective.network/)

See [cancelling queries and streams](docs/CANCELLATION.md) for request, stream,
WebSocket, and transaction-observation cancellation with `AbortSignal`.

### Runtime support

The packages are published as ES2022. Minimum browsers: Chrome 93, Firefox 92, Safari / iOS 15.4 (viem, which the wallet packages use, calls `Object.hasOwn`).
Node.js needs 18+ (the clients use the global Fetch API), and the CommonJS build of sdk-ts loads
ESM-only dependencies: use `import`, or a Node.js with `require(esm)` (20.19+, 22.12+). webpack 4
(and Create React App 4) cannot parse the output; Metro (React Native) transpiles it. If your
bundler lowers the target below ES2022, static class fields become assignments that can't be
tree-shaken.

---

## 📜 Contribution

General contribution guidelines can be found on the [Contributing](CONTRIBUTING.md) page. There can be a package-specific contribution guides, please make sure you read them before you open a PR.

---

## ⛑ Support

Reach out to us at one of the following places!

- Website at <a href="https://injective.com" target="_blank">`injective.com`</a>
- Twitter at <a href="https://twitter.com/Injective_" target="_blank">`@Injective`</a>
- Discord at <a href="https://discord.com/invite/NK4qdbv" target="_blank">`Discord`</a>
- Telegram at <a href="https://t.me/joininjective" target="_blank">`Telegram`</a>

---

## 🔓 License

Copyright © 2021 - 2022 Injective Labs Inc. (https://injectivelabs.org/)

<a href="https://iili.io/mNneZN.md.png"><img src="https://iili.io/mNneZN.md.png" style="width: 300px; max-width: 100%; height: auto" />

Originally released by Injective Labs Inc. under: <br />
Apache License <br />
Version 2.0, January 2004 <br />
http://www.apache.org/licenses/

<p>&nbsp;</p>
<div align="center">
  <sub><em>Powering the future of decentralized finance.</em></sub>
</div>
