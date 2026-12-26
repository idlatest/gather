import { useId } from 'react'

export function Brand() {
  return (
    <div className="brand">
      <svg aria-hidden viewBox="0 0 44 44" width="37" height="37">
        <path fill="#a9edc1" d="M19 3h6v9h12v6H25v18h-6V18H7v-6h12z" />
        <path fill="#eff9e8" d="M3 21q13 0 14 19Q4 36 3 21m38 0q-13 0-14 19 13-4 14-19" />
      </svg>
      Gather
    </div>
  )
}
export function Chapel() {
  const skyId = useId()
  return (
    <svg
      className="chapel"
      viewBox="0 0 240 176"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <linearGradient id={skyId} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <circle fill={'url(#' + skyId + ')'} cx="147" cy="71" r="51" stroke="none" />
      <path
        d="M6 97Q34 78 67 87T108 89M158 98Q209 59 249 77M-6 115Q27 91 78 101L99 106M150 106Q215 84 245 96"
        opacity=".47"
      />
      <path d="M-8 114Q61 100 143 126T247 138M-9 129Q30 112 96 131T234 158M-5 150Q38 126 104 148M107 116Q176 90 251 116M159 131Q220 109 250 120M197 138L242 133" />
      <path d="M70 110v-27l24-24 24 24v32M65 84l29-30 29 30M95 55l42 5 25 26-42-3M158 87v20M84 110v-13a10 10 0 0 1 20 0v15M94 88v23M124 104V94q4-8 8 0v10zm17-2V92q4-8 8 0v10zM103 56V41l10-19 10 19v17M103 41l20 1m-10-20V9m-6 6h12m-9 39v-6q3-6 6 0v6z" />
      <circle cx="94" cy="75" r="5" />
      <path d="M44 110V76m-1 29C23 98 38 64 44 59c7 12 19 43 0 46M26 111V94m0 12C12 99 22 84 26 80c8 14 11 22 0 26m159-5V78m0 19c-14-4-7-28 0-38 10 16 11 35 0 38m17 7V89m0 9c-11-3-4-24 0-28 8 12 8 27 0 28M38 35q4-2 8 2 4-6 9-5m-3 15q4-1 7 2 1-3 6-4m119-13q5-1 7 3 4-5 9-4" />
    </svg>
  )
}
