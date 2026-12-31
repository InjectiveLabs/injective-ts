import { vi, test, expect, describe, expectTypeOf } from 'vitest'
import {
  grpcPagingToPagingV2,
  fetchAllWithPagination,
  fetchAllWithTokenPagination,
} from './pagination.js'
import type { PaginationOption } from '../types/pagination.js'

describe('fetchAllWithTokenPagination', () => {
  test.each([false, true])(
    'accepts legacy callback defaults with accumulator=%s',
    async (withAccumulator) => {
      let page = 0
      const calls: number[] = []
      async function method(_args: { perPage?: number }, currency = 'USD') {
        calls.push(arguments.length)

        return {
          funds: [currency],
          next: ++page === 1 ? ['next-token'] : [],
        }
      }
      const response = withAccumulator
        ? await fetchAllWithTokenPagination({ perPage: 1 }, method, ['seed'])
        : await fetchAllWithTokenPagination({ perPage: 1 }, method)

      expectTypeOf(response.funds).toEqualTypeOf<string[]>()
      expect(response.funds).toEqual(
        withAccumulator ? ['seed', 'USD', 'USD'] : ['USD', 'USD'],
      )
      expect(calls).toEqual([1, 1])
    },
  )

  test('returns a next-only response without throwing', async () => {
    const response = await fetchAllWithTokenPagination(undefined, async () => ({
      next: [],
    }))

    expect(response).toEqual({ next: [] })
  })

  test('forwards options to every page and keeps accumulated results', async () => {
    const options = { signal: new AbortController().signal }
    const receivedOptions: unknown[] = []
    let page = 0
    const method = vi.fn(async (_args: unknown, pageOptions?: unknown) => {
      receivedOptions.push(pageOptions)

      const currentPage = page++

      return {
        funds: [{ id: currentPage + 1 }],
        next: currentPage === 0 ? ['next-token'] : [],
      }
    })

    const response = await fetchAllWithTokenPagination(
      { perPage: 1 },
      method,
      options,
    )

    expect(method).toHaveBeenCalledTimes(2)
    expect(receivedOptions).toEqual([options, options])
    expect(response).toEqual({
      funds: [{ id: 1 }, { id: 2 }],
      next: [],
    })
  })

  test('rejects pre-aborted calls without invoking the page method', async () => {
    const controller = new AbortController()
    controller.abort('token pagination cancelled')
    const method = vi.fn()

    await expect(
      fetchAllWithTokenPagination({ perPage: 1 }, method, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      name: 'AbortError',
      reason: 'token pagination cancelled',
    })
    expect(method).not.toHaveBeenCalled()
  })
})

describe('fetchAllWithPagination', () => {
  test.each([false, true])(
    'accepts legacy callback defaults with accumulator=%s',
    async (withAccumulator) => {
      let page = 0
      const calls: number[] = []
      async function method(
        _args: { limit?: number },
        includeMetadata = false,
      ) {
        calls.push(arguments.length)

        return {
          items: [includeMetadata],
          pagination: { next: ++page === 1 ? 'next-key' : '', total: 2 },
        }
      }
      const response = withAccumulator
        ? await fetchAllWithPagination({ limit: 1 }, method, [true])
        : await fetchAllWithPagination({ limit: 1 }, method)

      expectTypeOf(response.items).toEqualTypeOf<boolean[]>()
      expect(response.items).toEqual(
        withAccumulator ? [true, false, false] : [false, false],
      )
      expect(calls).toEqual([1, 1])
    },
  )

  test('retains the legacy accumulator argument', async () => {
    const result = [1]
    const response = await fetchAllWithPagination(
      { limit: 1 },
      async () => ({ items: [2], pagination: { next: '', total: 2 } }),
      result,
    )

    expect(response.items).toEqual([1, 2])
    expect(result).toEqual([1, 2])
  })

  test('forwards options to every page and merges results', async () => {
    const options = { signal: new AbortController().signal }
    const receivedOptions: unknown[] = []
    let page = 0
    const method = vi.fn(async (_args: unknown, pageOptions?: unknown) => {
      receivedOptions.push(pageOptions)

      const currentPage = page++

      return {
        items: [{ id: currentPage + 1 }],
        pagination: {
          next: currentPage === 0 ? 'next-key' : '',
          total: 2,
        },
      }
    })

    const response = await fetchAllWithPagination({ limit: 1 }, method, options)

    expect(method).toHaveBeenCalledTimes(2)
    expect(receivedOptions).toEqual([options, options])
    expect(response).toEqual({
      items: [{ id: 1 }, { id: 2 }],
      pagination: { next: '', total: 2 },
    })
  })

  test.each([{ limit: 2 }, undefined])(
    'passes the next key inside nested pagination %o',
    async (pagination) => {
      const method = vi.fn(
        async (args: { voter: string; pagination?: PaginationOption }) =>
          args.pagination?.key === 'next-key'
            ? { items: [3], pagination: { next: '', total: 3 } }
            : {
                items: [1, 2],
                // stop after the second call so a lost key can not loop forever
                pagination: {
                  next: method.mock.calls.length < 2 ? 'next-key' : '',
                  total: 3,
                },
              },
      )

      const response = await fetchAllWithPagination(
        { voter: 'inj1', pagination },
        method,
      )

      expect(response.items).toEqual([1, 2, 3])
      expect(method).toHaveBeenNthCalledWith(2, {
        voter: 'inj1',
        pagination: { ...pagination, key: 'next-key' },
      })
    },
  )

  test('an abort observed after a page prevents the next request', async () => {
    const controller = new AbortController()
    const method = vi.fn(async () => {
      const response = {
        items: [1],
        pagination: { next: 'next-key', total: 2 },
      }

      controller.abort('stopped between pages')

      return response
    })

    await expect(
      fetchAllWithPagination({ limit: 1 }, method, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      name: 'AbortError',
      reason: 'stopped between pages',
    })
    expect(method).toHaveBeenCalledTimes(1)
  })

  test('rejects pre-aborted calls without invoking the page method', async () => {
    const controller = new AbortController()
    controller.abort(new Error('pagination cancelled'))
    const method = vi.fn()

    await expect(
      fetchAllWithPagination({ limit: 1 }, method, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      name: 'AbortError',
      reason: expect.objectContaining({ message: 'pagination cancelled' }),
    })
    expect(method).not.toHaveBeenCalled()
  })
})

describe('grpcPagingToPagingV2', () => {
  test.each([true, false])('keeps the explorer pruned=%s flag', (pruned) => {
    const paging = grpcPagingToPagingV2({
      total: 5n,
      from: 1,
      to: 5,
      countBySubaccount: 0n,
      next: ['token'],
      pruned,
    })

    expect(paging).toEqual({
      total: 5,
      from: 1,
      to: 5,
      countBySubaccount: 0,
      next: ['token'],
      pruned,
    })
  })
})
