export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M10 1.9c3.2 3.6 5.35 6.3 5.35 9.15a5.35 5.35 0 1 1-10.7 0C4.65 8.2 6.8 5.5 10 1.9Z"
        fill="currentColor"
      />
      <rect x="6.75" y="10.85" width="6.5" height="1.2" rx="0.6" fill="var(--bg-canvas)" opacity="0.92" />
      <rect x="6.75" y="13.75" width="6.5" height="1.2" rx="0.6" fill="var(--bg-canvas)" opacity="0.58" />
    </svg>
  );
}
