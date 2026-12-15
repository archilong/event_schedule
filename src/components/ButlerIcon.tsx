export function ButlerIcon({
  size = 20,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="2.75"
        y="2.75"
        width="18.5"
        height="18.5"
        rx="6"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M12 6.6L13.35 10.15L16.9 11.5L13.35 12.85L12 16.4L10.65 12.85L7.1 11.5L10.65 10.15L12 6.6Z"
        fill="currentColor"
      />
      <circle cx="17.2" cy="6.8" r="1.15" fill="currentColor" />
    </svg>
  );
}

export function ButlerAvatarOrb({ size = 48 }: { size?: number }) {
  const starSize = Math.round(size * 0.56);
  return (
    <span
      className="apple-butler-orb"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={starSize}
        height={starSize}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M11.5 2.5L13.7 8.8L20 11L13.7 13.2L11.5 19.5L9.3 13.2L3 11L9.3 8.8L11.5 2.5Z"
          fill="#FFFFFF"
        />
        <path
          d="M18.6 3.6L19.4 5.8L21.6 6.6L19.4 7.4L18.6 9.6L17.8 7.4L15.6 6.6L17.8 5.8L18.6 3.6Z"
          fill="rgba(255,255,255,0.86)"
        />
      </svg>
    </span>
  );
}
