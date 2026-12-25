export function SahlBrandIcon({ className = 'w-14 h-14' }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      {/* Saqr primary logo: falcon arrow over rising green bars */}
      <path d="M8 62 62 22l30 14-10 12-10-5v39H58V38L8 62Z" fill="#0B1B33" />
      <circle cx="65" cy="34" r="3.4" fill="#fff" />
      <path d="M14 66l10-5v21H14zM29 58l10-5v29H29zM44 50l10-5v37H44z" fill="#07966B" />
    </svg>
  );
}
