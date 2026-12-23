export function SahlBrandIcon({ className = 'w-14 h-14' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Cart handle & frame */}
      <path
        d="M14 14H24L31 54H62"
        stroke="currentColor"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Wheels */}
      <circle cx="35" cy="63" r="4.5" fill="currentColor" />
      <circle cx="57" cy="63" r="4.5" fill="currentColor" />
      {/* Calculator basket body */}
      <rect
        x="29"
        y="18"
        width="36"
        height="30"
        rx="3"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="3.2"
      />
      {/* Calculator symbols (+, -, x, ÷) */}
      <path d="M36 27H42M39 24V30" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M51 27H57" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M36.5 36.5L41.5 41.5M41.5 36.5L36.5 41.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M51 39H57" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="54" cy="35.5" r="1.3" fill="currentColor" />
      <circle cx="54" cy="42.5" r="1.3" fill="currentColor" />
    </svg>
  );
}
