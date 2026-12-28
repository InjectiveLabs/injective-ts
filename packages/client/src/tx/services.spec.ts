import { it, expect, describe } from 'vitest'
import { ScalarType } from '@protobuf-ts/runtime'
import { Service as GeneratedTxService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import { Service as GeneratedBlockService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/tendermint/v1beta1/query_pb'
import { MinimalTxService } from './tx-service.js'
import { LatestBlockService } from './block-service.js'
import type { FieldInfo, IMessageType } from '@protobuf-ts/runtime'

const describeField = (field: FieldInfo) => ({
  no: field.no,
  name: field.name,
  repeat: field.repeat,
  localName: field.localName,
  type:
    field.kind === 'scalar'
      ? { scalar: field.T, long: field.L }
      : // Enums have the encoding of an `int32`.
        field.kind === 'enum'
        ? { scalar: ScalarType.INT32, long: undefined }
        : field.kind,
})

const pairFields = (
  written: IMessageType<any>,
  generated: IMessageType<any>,
  path = written.typeName,
): (readonly [string, FieldInfo, FieldInfo | undefined])[] =>
  written.fields.flatMap((field) => {
    const twin = generated.fields.find(({ no }) => no === field.no)
    const name = `${path}.${field.name}`

    return [
      [name, field, twin] as const,
      ...(field.kind === 'message' && twin?.kind === 'message'
        ? pairFields(field.T(), twin.T(), name)
        : []),
    ]
  })

describe.each([
  [MinimalTxService, GeneratedTxService, ['Simulate', 'GetTx', 'BroadcastTx']],
  [LatestBlockService, GeneratedBlockService, ['GetLatestBlock']],
])('$typeName', (written, generated, names) => {
  it('has the methods in the order that the client uses', () => {
    expect(written.typeName).toBe(generated.typeName)
    expect(written.methods.map(({ name }) => name)).toEqual(names)
  })

  it.each(names)('describes %s like the generated types do', (name) => {
    const method = written.methods.find((entry) => entry.name === name)!
    const twin = generated.methods.find((entry) => entry.name === name)!

    expect(method.I.typeName).toBe(twin.I.typeName)
    expect(method.O.typeName).toBe(twin.O.typeName)
    expect([method.clientStreaming, method.serverStreaming]).toEqual([
      twin.clientStreaming,
      twin.serverStreaming,
    ])

    const fields = [
      ...pairFields(method.I, twin.I),
      ...pairFields(method.O, twin.O),
    ]

    expect(fields.length).toBeGreaterThan(0)

    for (const [path, field, expected] of fields) {
      expect({ path, ...describeField(field) }).toEqual({
        path,
        ...(expected && describeField(expected)),
      })
    }
  })
})

describe('GetLatestBlock', () => {
  const { O: written } = LatestBlockService.methods[0]!
  const { O: generated } = GeneratedBlockService.methods.find(
    ({ name }) => name === 'GetLatestBlock',
  )!

  it.each(['block', 'sdkBlock'])('reads the height of %s', (field) => {
    const bytes = generated.toBinary(
      generated.create({
        [field]: { header: { height: 2n ** 60n, chainId: 'injective-1' } },
      }),
    )

    expect(written.fromBinary(bytes)).toMatchObject({
      [field]: { header: { height: 2n ** 60n } },
    })
  })
})
