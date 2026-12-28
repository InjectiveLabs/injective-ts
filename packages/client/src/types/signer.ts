import type { Hex, Coin, AminoMsg } from './common.js'

/** The fields of a `cosmos.tx.v1beta1.SignDoc`. */
export type SignDocBytes = {
  readonly bodyBytes: Uint8Array
  readonly authInfoBytes: Uint8Array
  readonly chainId: string
  readonly accountNumber: bigint
}

export type SignerAccount = {
  readonly address: string
  /** Compressed secp256k1 public key (33 bytes). */
  readonly pubKey: Uint8Array
}

export type DirectSignResult = {
  /** What the wallet signed, which may differ from what was requested. */
  readonly signed: SignDocBytes
  readonly signature: Uint8Array
}

export type StdFee = {
  readonly amount: readonly Coin[]
  readonly gas: string
  readonly payer?: string
  readonly granter?: string
}

export type StdSignDoc = {
  readonly chain_id: string
  readonly account_number: string
  readonly sequence: string
  readonly timeout_height?: string
  readonly fee: StdFee
  readonly msgs: readonly AminoMsg[]
  readonly memo: string
}

export type AminoSignResult = {
  /** What the wallet signed, which may differ from what was requested. */
  readonly signed: StdSignDoc
  readonly signature: Uint8Array
}

export type Eip712TypedDataField = {
  readonly name: string
  readonly type: string
}

export type Eip712Types = Readonly<
  Record<string, readonly Eip712TypedDataField[]>
>

/** Has the fields that `types.EIP712Domain` declares. */
export type Eip712Domain = {
  readonly name: string
  readonly version?: string
  readonly chainId?: number
  readonly verifyingContract?: string
  readonly salt?: string
}

/**
 * Injective's domain is not standard (`salt` is a `string`), so `types` always
 * includes `EIP712Domain`. Pass it on to the wallet as is.
 */
export type InjectiveTypedData = {
  readonly types: Eip712Types & {
    readonly EIP712Domain: readonly Eip712TypedDataField[]
  }
  readonly primaryType: string
  readonly domain: Eip712Domain
  readonly message: Record<string, unknown>
}

export type Eip712Version = 'v1' | 'v2'

export const Eip712Version = {
  v1: 'v1',
  v2: 'v2',
} as const satisfies Record<Eip712Version, Eip712Version>

export type CosmosDirectSigner = {
  readonly type: 'cosmos-direct'
  getAccount(): Promise<SignerAccount>
  signDirect(address: string, signDoc: SignDocBytes): Promise<DirectSignResult>
  /** Signs a text that is not a transaction (ADR-36), returning base64. */
  signArbitrary?(
    chainId: string,
    address: string,
    data: string,
  ): Promise<string>
}

export type CosmosAminoSigner = {
  readonly type: 'cosmos-amino'
  getAccount(): Promise<SignerAccount>
  signAmino(address: string, signDoc: StdSignDoc): Promise<AminoSignResult>
  /** Signs a text that is not a transaction (ADR-36), returning base64. */
  signArbitrary?(
    chainId: string,
    address: string,
    data: string,
  ): Promise<string>
}

export type Eip712Signer = {
  readonly type: 'eip712'
  /** Defaults to `v2`. */
  readonly eip712Version?: Eip712Version
  getAddress(): Promise<Hex>
  /** When omitted, the key is recovered from the first signature. */
  getPubKey?(): Promise<Uint8Array>
  /**
   * The chain the wallet is connected to. Wallets reject typed data made for
   * another chain, so it selects the domain's `chainId`: Injective EVM or
   * Ethereum. Defaults to the network's `ethereumChainId`.
   */
  getChainId?(): Promise<number>
  signTypedData(payload: InjectiveTypedData): Promise<Hex>
}

export type DigestSigner = {
  readonly type: 'digest'
  getAccount(): Promise<SignerAccount>
  /** Signs a 32-byte digest as is, returning the 64-byte `r || s`. */
  signDigest(digest: Uint8Array): Promise<Uint8Array>
}

export type Signer =
  | CosmosDirectSigner
  | CosmosAminoSigner
  | Eip712Signer
  | DigestSigner

/** Every value of a signer's `type` tag. */
export const SignerType = {
  digest: 'digest',
  eip712: 'eip712',
  cosmosAmino: 'cosmos-amino',
  cosmosDirect: 'cosmos-direct',
} as const
