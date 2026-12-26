import { useEffect, useState, type ReactNode } from 'react'
import { useChurch } from '../../components/common'
import { api } from '../../lib/api'

type Image = { image: string; revision: string }
const inFlight = new Map<string, Promise<Image>>()

// Deduplicate simultaneous requests (directory + profile) without keeping photos
// around after their components unmount or including them in the station roster.
export function usePortrait(id: string, enabled = true) {
  const { data, station } = useChurch()
  const revision = enabled && station.online && data.photoVersions?.[id]
  const tag =
    revision && JSON.stringify([data.workspace?.workspaceId, data.user.id, data.expiresAt, id, revision])
  const [loaded, setLoaded] = useState<{ tag: string; src?: string }>()
  useEffect(() => {
    if (!tag) return
    let active = true
    let request = inFlight.get(tag)
    if (!request) {
      request = api<Image>('members/' + id + '/photo').finally(() => inFlight.delete(tag))
      inFlight.set(tag, request)
    }
    request.then(
      (result) => {
        if (active) setLoaded({ tag, src: result.revision === revision ? result.image : undefined })
      },
      () => {
        if (active) setLoaded({ tag })
      },
    )
    return () => {
      active = false
    }
  }, [tag, id, revision])
  const current = tag && loaded?.tag === tag ? loaded : undefined
  return { src: current?.src, loading: !!tag && !current, error: !!current && !current.src }
}

export function Portrait({ id, children }: { id: string; children: ReactNode }) {
  const { src } = usePortrait(id)
  return src ? <img className="avatar member-portrait" alt="" src={src} /> : children
}
