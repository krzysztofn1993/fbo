/**
 * The logo mark of the app, a coin in a hat, in the colour of the text
 * around it. Decorative: the name of the app always stands next to it.
 */
export function AppMark({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <g transform="rotate(-7 32 20)">
        <path d="M16 17L18.5 6C19 3 22 2 25 3L32 6L39 3C42 2 45 3 45.5 6L48 17Z" />
        <path d="M15.3 20H48.7L49.5 23.5C54 24 59 25.5 62 28.5C54 30.5 43 29 32 29C21 29 10 30.5 2 28.5C5 25.5 10 24 14.5 23.5Z" />
      </g>
      <path
        fillRule="evenodd"
        d="M12.5 35.5L51 31A20.5 20.5 0 1 1 12.5 35.5ZM29 40V54H35V40Z"
      />
    </svg>
  );
}
