export function EmailIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <rect x="2" y="4" width="20" height="16" rx="2" stroke="currentColor" strokeWidth="1.5" fill="none" />
      <path d="M3 6.5l8.5 6L20 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PhoneIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2A19.86 19.86 0 0 1 3 5.18 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.72c.12 1.05.5 2.07 1.12 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function LinkedInIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <rect x="2" y="3" width="20" height="18" rx="2" stroke="currentColor" strokeWidth="1.5" fill="none" />
      <path d="M8 11v6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="8" cy="7" r="1.5" fill="currentColor" />
      <path d="M16 11v3a2 2 0 0 1 2 2v1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 11v6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function GitHubIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.1-1.47-1.1-1.47-.9-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.95 0-1.09.39-1.98 1.03-2.67-.1-.26-.45-1.28.1-2.67 0 0 .84-.27 2.75 1.03A9.56 9.56 0 0 1 12 6.8c.85.004 1.71.115 2.51.337 1.9-1.3 2.74-1.03 2.74-1.03.55 1.39.2 2.41.1 2.67.64.69 1.03 1.58 1.03 2.67 0 3.85-2.34 4.7-4.57 4.95.36.31.68.92.68 1.86v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2z" fill="currentColor" />
    </svg>
  );
}

export function GitLabIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <path d="M12 2l1.6 4.8L18 8l-3.4 3.6L16 16l-4-2-4 2 1.4-4.4L6 8l4.4-1.2L12 2z" fill="currentColor" />
    </svg>
  );
}

export function GoogleIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <path d="M21.6 12.23c0-.68-.06-1.33-.18-1.96H12v3.71h5.48c-.24 1.34-1 2.48-2.12 3.24v2.68h3.42c2-1.84 3.18-4.58 3.18-7.67z" fill="#4285F4"/>
      <path d="M12 22c2.7 0 4.98-.9 6.64-2.44l-3.42-2.68c-.95.64-2.17 1.02-3.22 1.02-2.48 0-4.58-1.68-5.33-3.94H2.98v2.46C4.63 19.9 8.03 22 12 22z" fill="#34A853"/>
      <path d="M6.67 13.96A6.01 6.01 0 0 1 6 12c0-.66.1-1.3.29-1.9V7.64H2.98A9.99 9.99 0 0 0 2 12c0 1.6.38 3.12 1.05 4.46l2.62-2.5z" fill="#FBBC05"/>
      <path d="M12 6.5c1.47 0 2.8.5 3.84 1.48l2.88-2.88C16.95 3.54 14.67 2.5 12 2.5 8.03 2.5 4.63 4.6 2.98 7.64l3.31 2.46C7.42 8.18 9.52 6.5 12 6.5z" fill="#EA4335"/>
    </svg>
  );
}

export function AppleIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <path d="M16.365 1.43c-.96.08-2.22.63-2.93 1.52-.64.82-1.2 2.11-.98 3.35 1.04.02 2.33-.67 3.02-1.49.62-.76 1.09-1.96.89-3.38z" fill="currentColor"/>
      <path d="M20.5 8.5c-.2-.34-1.13-1.27-2.52-1.27-1.17 0-2.09.78-2.79.78-.72 0-1.88-.77-3.11-.77-2.47 0-4.76 2.13-4.76 5.99 0 1.98.7 4.2 1.56 5.58.57.9 1.25 1.92 2.14 1.88.86-.04 1.18-.56 2.22-.56 1.04 0 1.35.56 2.24.54.96-.02 1.57-1.02 2.16-1.96.68-1.07.97-2.1 1.01-2.16-.02-.01-2.08-.8-2.1-3.18-.03-2.5 2.05-3.58 2.17-3.64-.47-.68-.76-1.65-.6-2.59.37-.02 1.43-.16 2.09-.87z" fill="currentColor"/>
    </svg>
  );
}

export default {};
