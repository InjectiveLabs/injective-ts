export type ContractPosition = {
  readonly blockHeight: bigint
  readonly txIndex: bigint
}

export type ContractInfo = {
  /** The `inj1` address. */
  readonly address: string
  readonly codeId: bigint
  /** The `inj1` address that instantiated it. */
  readonly creator: string
  /** The address that can migrate it. Empty when nobody can. */
  readonly admin: string
  readonly label: string
  readonly created?: ContractPosition
  /** Empty when the contract does not use IBC. */
  readonly ibcPortId: string
}
