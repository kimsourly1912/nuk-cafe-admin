import { describe, expect, it } from 'vitest'
import type { MarketingPost } from '#shared/contracts/marketing'
import type { PostForm } from '../schemas/post-form'
import { localInputValue } from '~/utils/date-format'
import { postFormIssues, postRequest, suggestedTime, writtenBefore } from '../schemas/post-form'

const now = new Date(2026, 9, 15, 12, 10)
const form = (over: Partial<PostForm> = {}): PostForm => ({ channelIds: ['c1'], caption: ' Coffee week ', withPoster: true, when: 'now', at: '', ...over })

describe('post form', () => {
  it('formats and suggests times in this device\'s time', () => {
    expect(localInputValue(now)).toBe('2026-10-15T12:10')
    expect(suggestedTime(now)).toBe('2026-10-15T13:00')
    expect(suggestedTime(new Date(2026, 9, 15, 12, 40))).toBe('2026-10-15T14:00')
  })

  it('needs a channel, a caption and a time ahead within 30 days', () => {
    expect(postFormIssues(form(), now, null)).toEqual({})
    expect(postFormIssues(form({ channelIds: [], caption: '  ' }), now, null)).toEqual({ channelIds: 'Choose at least one channel', caption: 'Write a caption' })
    expect(postFormIssues(form({ caption: 'x'.repeat(1001) }), now, null).caption).toBe('At most 1000 characters')
    expect(postFormIssues(form({ when: 'later', at: '' }), now, null).at).toBe('Choose a date and time')
    expect(postFormIssues(form({ when: 'later', at: '2026-10-15T12:00' }), now, null).at).toMatch(/passed/)
    expect(postFormIssues(form({ when: 'later', at: '2026-11-20T12:00' }), now, null).at).toBe('Choose a time within 30 days.')
    expect(postFormIssues(form({ when: 'later', at: '2026-10-16T09:00' }), now, null)).toEqual({})
  })

  it('refuses a time after the promotion\'s last day', () => {
    const at = (value: string) => postFormIssues(form({ when: 'later', at: value }), now, '2026-10-17').at
    expect(at('2026-10-17T23:59')).toBeUndefined()
    expect(at('2026-10-18T00:00')).toBe('The promotion\'s last day is 17 Oct 2026. Choose an earlier time.')
    expect(postFormIssues(form(), now, '2026-10-17')).toEqual({})
  })

  it('sends the trimmed caption, the poster only when there is one, and the time as ISO', () => {
    expect(postRequest(form(), true)).toEqual({ channelIds: ['c1'], caption: 'Coffee week', withPoster: true, at: null })
    expect(postRequest(form(), false).withPoster).toBe(false)
    expect(postRequest(form({ when: 'later', at: '2026-10-16T09:00' }), true).at).toBe(new Date(2026, 9, 16, 9, 0).toISOString())
  })

  it('finds the waiting posts written before the promotion\'s last change', () => {
    const post = (id: string, over: Partial<MarketingPost> = {}): MarketingPost => ({
      id, promotionId: 'p1', channel: { id: 'c1', title: 'News', kind: 'telegram_channel' }, status: 'pending', caption: 'Coffee week', withPoster: true, scheduledAt: '2026-10-16T09:00:00.000Z',
      attempts: 0, sentAt: null, url: null, reason: null, createdBy: null, createdAt: '2026-10-14T09:00:00.000Z', version: 1, ...over,
    })
    const posts = [
      post('before'),
      post('after', { createdAt: '2026-10-15T01:00:00.000Z' }),
      post('sent', { status: 'sent' }),
      post('cancelled', { status: 'cancelled' }),
      post('being-tried', { attempts: 1 }),
      post('due', { scheduledAt: '2026-10-15T01:00:00.000Z' }),
    ]
    expect(writtenBefore(posts, '2026-10-15T00:00:00.000Z', new Date('2026-10-15T02:00:00.000Z')).map(p => p.id)).toEqual(['before'])
  })
})
