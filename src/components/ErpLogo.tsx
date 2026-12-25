export function SahlBrandIcon({ className = 'w-14 h-14' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Shaheen falcon: swept wing and hooked beak, gold accent */}
      <path
        d="M10 62C22 36 40 17 68 9c-7 9-11 16-11 24l13-5c-8 16-24 28-44 32l11-13c-9 7-18 11-27 15Z"
        fill="currentColor"
      />
      <path d="M18 68c14-3 27-10 37-21-6 12-18 20-37 21Z" fill="#C9A227" />
      <circle cx="55" cy="24" r="3.2" fill="#C9A227" />
      <path d="M12 70h24" stroke="#C9A227" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}
