import { useState, useEffect } from 'react'
import type { Wish } from '../data/invitation'
import { supabase, isSupabaseConfigured } from '../lib/supabase'

const STORAGE_KEY = 'wedding_wishes_data'

type WishRow = {
  id: number | string
  name: string
  message: string
  created_at?: string
}

function mapWish(row: WishRow): Wish {
  return {
    id: String(row.id),
    name: row.name,
    message: row.message,
    createdAt: formatRelativeTime(row.created_at)
  }
}

function getLocalWishes(): Wish[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const parsed = JSON.parse(stored)
      if (Array.isArray(parsed)) return parsed as Wish[]
    }
  } catch {
    // ignore
  }
  return []
}

function saveLocalWishes(wishes: Wish[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(wishes))
  } catch {
    // ignore
  }
}

function formatRelativeTime(dateStr?: string) {
  if (!dateStr) return 'Baru saja'
  const diff = Date.now() - new Date(dateStr).getTime()
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return 'Baru saja'
  if (minutes < 60) return `${minutes} mnt lalu`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} jam lalu`
  const days = Math.floor(hours / 24)
  return `${days} hr lalu`
}

function mergeWish(list: Wish[], wish: Wish) {
  if (list.some((item) => item.id === wish.id)) return list
  return [wish, ...list]
}

export function useWishes() {
  const [wishes, setWishes] = useState<Wish[]>(() => (isSupabaseConfigured ? [] : getLocalWishes()))
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const client = supabase
    if (!isSupabaseConfigured || !client) {
      setWishes(getLocalWishes())
      return
    }

    const fetchWishes = async () => {
      setIsLoading(true)
      setError(null)
      try {
        const { data, error: fetchError } = await client
          .from('wishes')
          .select('id,name,message,created_at')
          .order('created_at', { ascending: false })

        if (fetchError) {
          console.warn('Supabase fetch failed:', fetchError.message)
          setError('Gagal memuat ucapan dari server.')
          const cached = getLocalWishes()
          if (cached.length > 0) setWishes(cached)
          return
        }

        const mapped = (data ?? []).map((item) => mapWish(item as WishRow))
        setWishes(mapped)
        saveLocalWishes(mapped)
      } catch (err) {
        console.warn('Network error:', err)
        setError('Gagal memuat ucapan dari server.')
        const cached = getLocalWishes()
        if (cached.length > 0) setWishes(cached)
      } finally {
        setIsLoading(false)
      }
    }

    fetchWishes()

    const channel = client
      .channel('public:wishes')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'wishes' },
        (payload) => {
          const row = payload.new as WishRow
          setWishes((prev) => {
            const next = mergeWish(prev, mapWish(row))
            saveLocalWishes(next)
            return next
          })
        }
      )
      .subscribe()

    return () => {
      client.removeChannel(channel)
    }
  }, [])

  const addWish = async (name: string, message: string) => {
    const client = supabase
    const trimmedName = name.trim()
    const trimmedMessage = message.trim()
    if (!trimmedName || !trimmedMessage) return false

    if (!isSupabaseConfigured || !client) {
      const localWish: Wish = {
        id: Date.now().toString(),
        name: trimmedName,
        message: trimmedMessage,
        createdAt: 'Baru saja'
      }
      const next = [localWish, ...wishes]
      setWishes(next)
      saveLocalWishes(next)
      return true
    }

    try {
      setIsSubmitting(true)
      setError(null)
      const { data, error: insertError } = await client
        .from('wishes')
        .insert([{ name: trimmedName, message: trimmedMessage }])
        .select('id,name,message,created_at')
        .single()

      if (insertError) throw insertError

      if (data) {
        setWishes((prev) => {
          const next = mergeWish(prev, mapWish(data as WishRow))
          saveLocalWishes(next)
          return next
        })
      }
      return true
    } catch (err) {
      console.warn('Gagal kirim ucapan:', err)
      setError('Gagal mengirim ucapan. Coba lagi.')
      return false
    } finally {
      setIsSubmitting(false)
    }
  }

  return { wishes, addWish, isLoading, isSubmitting, error }
}
