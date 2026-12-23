import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { useSessionIdentity } from '../../app/composables/useSessionIdentity'
import { useWorkspaceSession } from '../../app/composables/useWorkspaceSession'

function deferred() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = () => done()
  })
  return { promise, resolve }
}

function setup() {
  const states = new Map<string, unknown>()
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useState', (key: string, init: () => unknown) => {
    if (!states.has(key)) states.set(key, ref(init()))
    return states.get(key)
  })
  const add = vi.fn()
  const check = vi.fn()
  const send = vi.fn().mockResolvedValue({ success: true })
  const callHook = vi.fn()
  const currentRoute = ref({ fullPath: '/counter' })
  const ready = deferred()
  let finish = () => {}
  const navigate = vi.fn(() => {
    currentRoute.value = { fullPath: '/sign-in' }
    ready.resolve()
  })
  vi.stubGlobal('navigateTo', navigate)
  vi.stubGlobal('apiFetch', check)
  vi.stubGlobal('useToast', () => ({ add }))
  vi.stubGlobal('useNuxtApp', () => ({
    $router: { currentRoute },
    callHook,
    runWithContext: (fn: () => unknown) => fn(),
    hooks: {
      hookOnce: (_name: string, callback: () => void) => {
        finish = callback
        return () => {}
      },
    },
  }))
  vi.stubGlobal('useSessionIdentity', useSessionIdentity)
  const identity = useSessionIdentity()
  const session = useWorkspaceSession('counter')
  const person = (userId: string) => ({ userId, email: '', name: userId, branches: [], mustChangePassword: false, twoFactorEnabled: false })
  session.setUser(person('alice'))
  return {
    add, check, send, navigate, callHook, session, identity, person,
    leave: () => session.leaveSignedOut('/sign-in', send),
    ready: ready.promise,
    finish: () => finish(),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('workspace sign-out', () => {
  it.each(['active', 'unknown'])('waits for confirmation when the session is %s and permits a retry', async (state) => {
    const f = setup()
    f.send.mockRejectedValueOnce(new Error('offline'))
    if (state === 'active') f.check.mockResolvedValue({ user: { id: 'alice' } })
    else f.check.mockRejectedValue(new Error('offline'))
    await f.leave()
    expect(f.add).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sign-out not confirmed' }))
    expect(f.navigate).not.toHaveBeenCalled()
    expect(f.callHook).not.toHaveBeenCalled()
    expect(f.session.user.value?.userId).toBe('alice')

    const retry = f.leave()
    await f.ready
    f.finish()
    await retry
    expect(f.check).toHaveBeenCalledTimes(1)
    expect(f.session.user.value).toBeNull()
    expect(f.callHook).toHaveBeenCalledWith('app:auth-changed', 'logout')
  })

  it('accepts a confirmed end without repeating the write', async () => {
    const f = setup()
    f.send.mockRejectedValueOnce(new Error('lost reply'))
    f.check.mockResolvedValue(null)
    const done = f.leave()
    await f.ready
    await f.leave()
    f.finish()
    await done
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.add).not.toHaveBeenCalled()
    expect(f.session.user.value).toBeNull()
  })

  it('preserves a newer login during the page swap', async () => {
    const f = setup()
    const done = f.leave()
    await f.ready
    await f.identity.change('login', 'counter', false)
    f.session.setUser(f.person('bob'))
    f.finish()
    await done
    expect(f.session.user.value?.userId).toBe('bob')
    expect(f.session.signingOut.value).toBe(false)
    expect(f.callHook).not.toHaveBeenCalledWith('app:auth-changed', 'logout')
  })

  it('only broadcasts the latest change after async cleanup', async () => {
    const f = setup()
    const cleanup = deferred()
    f.callHook.mockReturnValueOnce(cleanup.promise)
    const done = f.identity.change('logout', 'counter')
    await f.identity.change('login', 'counter', false)
    cleanup.resolve()
    await done
    expect(f.callHook).not.toHaveBeenCalledWith('app:auth-changed', 'logout')
  })
})
