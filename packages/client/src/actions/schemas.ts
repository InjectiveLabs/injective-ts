import * as v from 'valibot'
import { validateInput } from '../errors/index.js'
import { createAddressSchema } from '../encoding/addressSchema.js'
import { SignWith, ConfirmMode, FeeModeType } from '../types/index.js'
import {
  createWaitOptionsEntries,
  createPositiveNumberSchema,
} from '../tx/options.js'
import {
  hasOneFeePayerSignature,
  FEE_PAYER_NEEDS_ONE_SIGNATURE,
} from '../tx/fee-mode.js'
import type { ExecuteTxOptions, SubscribeOptions } from '../types/index.js'

/*
 * Schemas are created by functions because bundlers can't always tell that an
 * unused one is safe to remove.
 */

export const createDenomSchema = () =>
  v.pipe(v.string(), v.nonEmpty('Expected a denom'))

const PUB_KEY_LENGTH = 33

const createFeeModeSchema = () =>
  v.variant('type', [
    v.object({ type: v.literal(FeeModeType.direct) }),
    v.object({
      type: v.literal(FeeModeType.feeGrant),
      granter: v.optional(createAddressSchema()),
      fallbackToDelegation: v.optional(v.boolean()),
    }),
    v.object({ type: v.literal(FeeModeType.feeDelegation) }),
    v.pipe(
      v.object({
        type: v.literal(FeeModeType.feePayer),
        feePayer: createAddressSchema(),
        feePayerPubKey: v.optional(
          v.pipe(v.instance(Uint8Array), v.length(PUB_KEY_LENGTH)),
        ),
        coSign: v.optional(v.function()),
        feePayerSignature: v.optional(v.instance(Uint8Array)),
      }),
      v.check(
        (feeMode) => hasOneFeePayerSignature(feeMode),
        FEE_PAYER_NEEDS_ONE_SIGNATURE,
      ),
    ),
  ])

const createTxOptionsSchema = () =>
  v.pipe(
    v.object({
      ...createWaitOptionsEntries(),
      memo: v.optional(v.string()),
      onStatus: v.optional(v.function()),
      feeMode: v.optional(createFeeModeSchema()),
      signWith: v.optional(v.picklist([SignWith.session, SignWith.wallet])),
      timeoutHeight: v.optional(v.pipe(v.bigint(), v.minValue(0n))),
      timeoutBlocks: v.optional(
        v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
      ),
      confirm: v.optional(
        v.picklist([ConfirmMode.included, ConfirmMode.broadcast]),
      ),
      gas: v.optional(
        v.object({
          limit: v.optional(v.pipe(v.bigint(), v.gtValue(0n))),
          price: v.optional(v.pipe(v.bigint(), v.minValue(0n))),
          adjustment: v.optional(createPositiveNumberSchema()),
        }),
      ),
    }),
    v.forward(
      v.check(
        ({ timeoutBlocks, timeoutHeight }) =>
          timeoutBlocks === undefined || timeoutHeight === undefined,
        'Pass either timeoutBlocks or timeoutHeight, not both',
      ),
      ['timeoutBlocks'],
    ),
  )

export const assertTxOptions = (options?: ExecuteTxOptions): void => {
  validateInput(createTxOptionsSchema(), options ?? {})
}

const createSubscribeOptionsSchema = () =>
  v.object({
    onReconnect: v.optional(v.function()),
    idleTimeoutMs: v.optional(v.pipe(v.number(), v.finite(), v.minValue(0))),
    maxBufferSize: v.optional(
      v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    ),
    maxReconnectAttempts: v.optional(
      v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    ),
  })

export const assertSubscribeOptions = (options?: SubscribeOptions): void => {
  validateInput(createSubscribeOptionsSchema(), options ?? {})
}
