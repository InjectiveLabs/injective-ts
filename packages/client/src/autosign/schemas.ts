import * as v from 'valibot'

export const createNameSchema = () =>
  v.pipe(v.string(), v.nonEmpty('Expected a text that is not empty'))

const createV1Schema = () => v.object({ version: v.literal('v1') })

const createV2Schema = () =>
  v.object({ version: v.literal('v2'), origin: createNameSchema() })

export const createDeterministicDerivationSchema = () =>
  v.variant('version', [createV1Schema(), createV2Schema()])

export const createDerivationSchema = () =>
  v.variant('version', [
    createV1Schema(),
    createV2Schema(),
    v.object({ version: v.literal('ephemeral') }),
  ])

export const createGrantDurationSchema = () =>
  v.pipe(v.bigint(), v.gtValue(0n, 'Expected at least one second'))

export const createRenewThresholdSchema = () =>
  v.pipe(v.bigint(), v.minValue(0n))
