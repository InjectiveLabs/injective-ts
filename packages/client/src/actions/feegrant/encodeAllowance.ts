import * as v from 'valibot'
import {
  BasicAllowance,
  PeriodicAllowance,
  AllowedMsgAllowance,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/feegrant_pb'
import { FeeAllowanceType } from './types.js'
import { encodeMsg, toProtoAny } from '../encodeMsg.js'
import { toDurationProto, toTimestampProto } from '../../encoding/time.js'
import {
  BASIC_ALLOWANCE,
  PERIODIC_ALLOWANCE,
  ALLOWED_MSG_ALLOWANCE,
} from './typeUrls.js'
import {
  createCoinsSchema,
  createTimestampSchema,
  createMsgTypeUrlSchema,
  createNonEmptyCoinsSchema,
} from '../grantSchemas.js'
import type { JsonFormat } from '../encodeMsg.js'
import type { EncodedMsg } from '../../types/index.js'

/** The chain counts durations in nanoseconds, as an `int64`. */
const MAX_DURATION_SECONDS = (2n ** 63n - 1n) / 1_000_000_000n

const MS_PER_SECOND = 1_000

const createLimitsEntries = () => ({
  spendLimit: v.optional(createCoinsSchema(), []),
  expiration: v.optional(createTimestampSchema()),
})

const createBasicSchema = () =>
  v.object({
    type: v.literal(FeeAllowanceType.basic),
    ...createLimitsEntries(),
  })

const createPeriodicSchema = () =>
  v.pipe(
    v.object({
      type: v.literal(FeeAllowanceType.periodic),
      basic: v.optional(v.object(createLimitsEntries()), {}),
      periodSeconds: v.pipe(
        v.bigint(),
        v.minValue(1n, 'Expected at least one second'),
        v.maxValue(MAX_DURATION_SECONDS),
      ),
      periodSpendLimit: createNonEmptyCoinsSchema(),
      periodCanSpend: v.optional(createCoinsSchema()),
      periodReset: v.optional(createTimestampSchema()),
    }),
    v.forward(
      v.check(
        ({ basic: { spendLimit }, periodSpendLimit }) =>
          spendLimit.length === 0 ||
          periodSpendLimit.every(({ denom }) =>
            spendLimit.some((coin) => coin.denom === denom),
          ),
        'Expected only denoms that basic.spendLimit has',
      ),
      ['periodSpendLimit'],
    ),
  )

export const createAllowanceSchema = () =>
  v.variant('type', [
    createBasicSchema(),
    createPeriodicSchema(),
    v.object({
      type: v.literal(FeeAllowanceType.allowedMsg),
      allowance: v.variant('type', [
        createBasicSchema(),
        createPeriodicSchema(),
      ]),
      allowedMessages: v.pipe(
        v.array(createMsgTypeUrlSchema()),
        v.nonEmpty('Expected at least one message type'),
      ),
    }),
  ])

type ParsedBasicAllowance = v.InferOutput<ReturnType<typeof createBasicSchema>>

type ParsedPeriodicAllowance = v.InferOutput<
  ReturnType<typeof createPeriodicSchema>
>

export type ParsedAllowance = v.InferOutput<
  ReturnType<typeof createAllowanceSchema>
>

const toLimitsFields = (
  { timestampField }: JsonFormat,
  { spendLimit, expiration }: Omit<ParsedBasicAllowance, 'type'>,
) => ({
  spend_limit: spendLimit,
  ...timestampField('expiration', expiration),
})

const encodeBasic = ({
  spendLimit,
  expiration,
}: ParsedBasicAllowance): EncodedMsg =>
  encodeMsg({
    typeUrl: BASIC_ALLOWANCE,
    aminoType: 'cosmos-sdk/BasicAllowance',
    value: BasicAllowance.toBinary({ spendLimit, expiration }),
    toFields: (format) => toLimitsFields(format, { spendLimit, expiration }),
    ...(spendLimit.length === 0 && {
      eip712V1UnsupportedReason: 'it has no spend limit',
    }),
  })

const encodePeriodic = ({
  basic,
  periodSeconds,
  periodSpendLimit,
  periodCanSpend = periodSpendLimit,
  periodReset = toTimestampProto(
    BigInt(Math.floor(Date.now() / MS_PER_SECOND)) + periodSeconds,
  ),
}: ParsedPeriodicAllowance): EncodedMsg => {
  const period = toDurationProto(periodSeconds)

  return encodeMsg({
    typeUrl: PERIODIC_ALLOWANCE,
    aminoType: 'cosmos-sdk/PeriodicAllowance',
    value: PeriodicAllowance.toBinary({
      basic,
      period,
      periodSpendLimit,
      periodCanSpend,
      periodReset,
    }),
    toFields: (format) => ({
      basic: toLimitsFields(format, basic),
      period: format.duration(period),
      period_spend_limit: periodSpendLimit,
      period_can_spend: periodCanSpend,
      ...format.timestampField('period_reset', periodReset),
    }),
    eip712V1UnsupportedReason: 'it has a duration',
  })
}

export const encodeAllowance = (allowance: ParsedAllowance): EncodedMsg => {
  switch (allowance.type) {
    case 'basic':
      return encodeBasic(allowance)
    case 'periodic':
      return encodePeriodic(allowance)
    case 'allowedMsg': {
      const { allowedMessages } = allowance
      const encoded = encodeAllowance(allowance.allowance)

      return encodeMsg({
        typeUrl: ALLOWED_MSG_ALLOWANCE,
        aminoType: 'cosmos-sdk/AllowedMsgAllowance',
        value: AllowedMsgAllowance.toBinary({
          allowance: toProtoAny(encoded),
          allowedMessages,
        }),
        parts: [encoded],
        toFields: ({ nest }) => ({
          allowance: nest(encoded),
          allowed_messages: allowedMessages,
        }),
      })
    }
  }
}
