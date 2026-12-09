"use client"

import { useEffect, useState } from "react"
import { CHATBOT_AVATAR_FALLBACK } from "./chatbot-avatar-config"

export { CHATBOT_AVATAR_FALLBACK } from "./chatbot-avatar-config"

type Props = {
  src?: string | null
  alt?: string
  className: string
}

export default function ChatbotAvatar({ src, alt = "", className }: Props) {
  // Always paint the fast local fallback first, then swap in the remote GIF/WebP.
  const [source, setSource] = useState(CHATBOT_AVATAR_FALLBACK)

  useEffect(() => {
    const target = src?.trim()
    if (!target || target === CHATBOT_AVATAR_FALLBACK) {
      setSource(CHATBOT_AVATAR_FALLBACK)
      return
    }

    setSource(CHATBOT_AVATAR_FALLBACK)
    let cancelled = false
    const image = new Image()
    image.decoding = "async"
    image.onload = () => {
      if (!cancelled) setSource(target)
    }
    image.onerror = () => {
      if (!cancelled) setSource(CHATBOT_AVATAR_FALLBACK)
    }
    image.src = target

    return () => {
      cancelled = true
      image.onload = null
      image.onerror = null
    }
  }, [src])

  return (
    <img
      src={source}
      alt={alt}
      className={className}
      onError={() => setSource(CHATBOT_AVATAR_FALLBACK)}
    />
  )
}
