import { describe, expect, it } from 'vitest'
import { withTimeout } from './withTimeout'

describe('withTimeout', () => {
  it('rejects a load that never settles with an actionable message', async () => {
    await expect(withTimeout(new Promise<never>(() => undefined), 5, 'Não foi possível carregar.'))
      .rejects.toThrow('Não foi possível carregar.')
  })

  it('returns a result when the load completes before the deadline', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 100, 'timeout')).resolves.toBe('ok')
  })
})
