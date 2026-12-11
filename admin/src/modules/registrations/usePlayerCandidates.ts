import { useCallback, useRef, useState } from 'react'
import { callAdmin } from '../../api/admin'
import type { RegistrationCandidateItem, RegistrationCandidateList } from '../../api/types'

const PAGE_SIZE = 100

export function usePlayerCandidates(tournamentId: string) {
  const [items, setItems] = useState<RegistrationCandidateItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const sequence = useRef(0)
  const keywordRef = useRef('')
  const nextOffsetRef = useRef<number | null>(null)

  const search = useCallback(async (keyword: string, append = false) => {
    if (append && nextOffsetRef.current === null) return
    if (!append) {
      keywordRef.current = keyword.trim()
      nextOffsetRef.current = null
      setNextOffset(null)
    }
    const offset = append ? nextOffsetRef.current : 0
    const requestId = sequence.current + 1
    sequence.current = requestId
    if (append) setLoadingMore(true)
    else setLoading(true)
    setError(null)
    try {
      const result = await callAdmin<RegistrationCandidateList>('listRegistrationCandidates', {
        tournamentId,
        keyword: keywordRef.current || undefined,
        offset: offset ?? 0,
        limit: PAGE_SIZE
      })
      if (sequence.current !== requestId) return
      setItems((current) => append ? [...current, ...result.items] : result.items)
      nextOffsetRef.current = result.nextOffset
      setNextOffset(result.nextOffset)
    } catch (reason) {
      if (sequence.current !== requestId) return
      if (!append) setItems([])
      nextOffsetRef.current = null
      setNextOffset(null)
      setError(reason instanceof Error ? reason.message : '选手加载失败')
    } finally {
      if (sequence.current === requestId) {
        if (append) setLoadingMore(false)
        else setLoading(false)
      }
    }
  }, [tournamentId])

  const loadMore = useCallback(async () => {
    if (nextOffsetRef.current === null) return
    await search(keywordRef.current, true)
  }, [search])

  return { items, loading, loadingMore, error, hasMore: nextOffset !== null, search, loadMore }
}
