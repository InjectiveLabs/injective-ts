import * as v from 'valibot'
import { createDenomSchema } from './schemas.js'
import { toTimestampProto } from '../encoding/time.js'

const MS_PER_SECOND = 1_000

const compareDenoms = (a: string, b: string): number => (a < b ? -1 : 1)

export const hasNoDuplicates = (values: string[]): boolean =>
  new Set(values).size === values.length

/** The chain wants the coins sorted, and each denom once. */
export const createCoinsSchema = () =>
  v.pipe(
    v.array(
      v.object({
        denom: createDenomSchema(),
        amount: v.pipe(
          v.bigint(),
          v.gtValue(0n, 'Expected an amount above zero'),
        ),
      }),
    ),
    v.check(
      (coins) => hasNoDuplicates(coins.map(({ denom }) => denom)),
      'Expected each denom once',
    ),
    v.transform((coins) =>
      coins
        .map(({ denom, amount }) => ({ denom, amount: amount.toString() }))
        .sort((a, b) => compareDenoms(a.denom, b.denom)),
    ),
  )

export const createNonEmptyCoinsSchema = () =>
  v.pipe(createCoinsSchema(), v.nonEmpty('Expected at least one coin'))

export const createTimestampSchema = () =>
  v.pipe(
    v.date(),
    v.minValue(new Date(0)),
    v.maxValue(new Date('9999-12-31T23:59:59.999Z')),
    v.transform((date) =>
      toTimestampProto(Math.floor(date.getTime() / MS_PER_SECOND)),
    ),
  )

export const createMsgTypeUrlSchema = () =>
  v.pipe(
    v.string(),
    v.regex(
      /^\/[\w.]+$/,
      'Expected a type URL, e.g. /cosmos.bank.v1beta1.MsgSend',
    ),
  )
