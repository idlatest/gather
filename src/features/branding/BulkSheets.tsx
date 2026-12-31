import { QRCodeSVG } from 'qrcode.react'
import { useLayoutEffect, useRef } from 'react'
import type { Branding } from '../../../shared/types'
import { membershipId } from '../../lib/analytics'

export type PrintableCard = {
  id: string
  publicId?: string
  name: string
  token: string
  photo?: string
}

// Keep whole names and multi-word church titles wherever possible. Very long
// lines are fitted to the card's field without touching the QR quiet zone.
function Caption({
  text,
  x,
  y,
  width,
  size,
  preferLastSpace,
}: {
  text: string
  x: number
  y: number
  width: number
  size: number
  preferLastSpace?: boolean
}) {
  const letters = Array.from(text)
  const lines = [text]
  if (letters.length * size * 0.58 > width) {
    const middle = Math.floor(letters.length / 2)
    let split = middle
    for (let i = 0; i < middle / 2; i++) {
      if (letters[middle - i] === ' ') {
        split = middle - i
        break
      }
      if (letters[middle + i] === ' ') {
        split = middle + i
        break
      }
    }
    // Keep the first and middle names together when they fit on the first line.
    const lastSpace = letters.lastIndexOf(' ')
    if (preferLastSpace && lastSpace > 0 && lastSpace * size * 0.58 <= width) split = lastSpace
    lines[0] = letters.slice(0, split).join('').trim()
    lines.push(letters.slice(split).join('').trim())
  }
  return lines.map((line, index) => (
    <text
      key={index}
      x={x}
      y={y + (index - (lines.length - 1) / 2) * size * 1.06}
      fontSize={size}
      fontWeight={600}
      dominantBaseline="central"
      data-field-width={width}
      lengthAdjust="spacingAndGlyphs"
    >
      {line}
    </text>
  ))
}

function Card({ card, church, brand }: { card: PrintableCard; church: string; brand?: Branding }) {
  const publicId = membershipId(card)
  const color = brand?.accent ?? '#116953'
  const photo = brand?.cardPhoto && card.photo
  return (
    <svg
      viewBox="0 0 860 540"
      className="bulk-card"
      aria-label={'Membership card for ' + publicId}
      role="img"
    >
      <rect width="860" height="540" fill="white" stroke="#bac6c2" strokeWidth="3" />
      <rect width="860" height="120" fill={color} />
      {brand?.logo && (
        <>
          <rect x="20" y="15" width="90" height="90" rx="10" fill="white" />
          <image href={brand.logo} x="24" y="19" width="82" height="82" />
        </>
      )}
      <g fill="white">
        <Caption
          text={church}
          x={brand?.logo ? 135 : 37}
          y={60}
          width={brand?.logo ? 693 : 787}
          size={38}
        />
      </g>
      {photo && <image href={photo} x="37" y="142" width="132" height="132" />}
      <g fill="#192b27">
        <Caption text={card.name} x={37} y={photo ? 333 : 257} width={448} size={41} preferLastSpace />
        <text x="37" y={photo ? 430 : 368} fontWeight="560" fontSize={33} fill={color}>
          {publicId}
        </text>
      </g>
      <QRCodeSVG
        className="bulk-qr"
        x="515"
        y="137"
        size={320}
        value={card.token}
        level="M"
        marginSize={4}
      />
      <path d="M37 460H823" stroke="#ccd9d4" strokeWidth="2" />
      <g fill={color}>
        <Caption text={brand?.cardNote || 'Membership card'} x={37} y={500} width={786} size={25} />
      </g>
    </svg>
  )
}

export function BulkSheets({
  cards,
  church,
  brand,
}: {
  cards: PrintableCard[]
  church: string
  brand?: Branding
}) {
  const count = Math.ceil(cards.length / 10)
  const sheets = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const lines = Array.from(sheets.current!.querySelectorAll<SVGTextElement>('text[data-field-width]'))
    for (const line of lines) line.removeAttribute('textLength')
    // Read all widths before adjusting any of them to avoid reflow per card.
    const long = lines.filter((line) => line.getComputedTextLength?.() > Number(line.dataset.fieldWidth))
    for (const line of long) line.setAttribute('textLength', line.dataset.fieldWidth!)
  }, [cards])
  return (
    <div className="bulk-prints" ref={sheets}>
      {Array.from({ length: count }, (_, page) => (
        <section className="bulk-sheet" key={page}>
          <h3>
            Sheet {page + 1} of {count}
          </h3>
          {cards.slice(page * 10, page * 10 + 10).map((card) => (
            <Card key={card.id} card={card} church={church} brand={brand} />
          ))}
        </section>
      ))}
    </div>
  )
}
