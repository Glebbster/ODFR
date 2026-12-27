import { useId } from 'react';

const LOBE_PATH = 'M41.6 12.2 L43.3 13.2 L44.7 14.6 L45.8 16.2 L46.5 18.0 L47.0 19.9 L47.0 21.9 L46.8 23.8 L46.3 25.6 L45.5 27.3 L44.6 28.9 L43.5 30.2 L42.4 31.3 L41.3 32.2 L40.4 32.9 L39.5 33.5 L38.8 33.9 L38.3 34.4 L37.9 34.9 L37.8 35.5 L37.7 36.2 L37.8 37.0 L37.8 38.0 L37.9 39.3 L37.8 40.7 L37.7 42.2 L37.3 43.8 L36.7 45.5 L35.8 47.2 L34.6 48.7 L33.3 50.1 L31.7 51.2 L29.9 52.1 L28.0 52.6 L26.1 52.7 L24.2 52.4 L22.4 51.8 L20.7 50.8 L19.3 49.4 L18.2 47.8 L17.5 46.0 L17.0 44.1 L17.0 42.1 L17.2 40.2 L17.7 38.4 L18.5 36.7 L19.4 35.1 L20.5 33.8 L21.6 32.7 L22.7 31.8 L23.6 31.1 L24.5 30.5 L25.2 30.1 L25.7 29.6 L26.1 29.1 L26.2 28.5 L26.3 27.8 L26.2 27.0 L26.2 26.0 L26.1 24.7 L26.2 23.3 L26.3 21.8 L26.7 20.2 L27.3 18.5 L28.2 16.8 L29.4 15.3 L30.7 13.9 L32.3 12.8 L34.1 11.9 L36.0 11.4 L37.9 11.3 L39.8 11.6 Z';

const EPR_CURVE_PATH = 'M7.4 31.0 L7.9 30.9 L8.3 30.8 L8.8 30.6 L9.2 30.4 L9.7 30.2 L10.1 30.0 L10.6 29.7 L11.0 29.3 L11.5 28.9 L11.9 28.3 L12.4 27.7 L12.8 26.9 L13.3 26.0 L13.7 24.9 L14.2 23.6 L14.6 22.2 L15.1 20.8 L15.5 19.6 L16.0 19.1 L16.4 19.9 L16.9 22.4 L17.3 26.7 L17.8 32.2 L18.2 37.5 L18.7 41.4 L19.1 43.5 L19.6 43.9 L20.0 43.2 L20.5 41.9 L20.9 40.4 L21.4 38.9 L21.8 37.6 L22.3 36.4 L22.7 35.3 L23.2 34.4 L23.6 33.5 L24.1 32.7 L24.6 31.9 L25.0 31.2 L25.5 30.3 L25.9 29.4 L26.4 28.4 L26.8 27.2 L27.3 25.7 L27.7 23.9 L28.2 21.7 L28.6 19.1 L29.1 16.2 L29.5 13.5 L30.0 11.8 L30.4 12.8 L30.9 17.9 L31.3 27.2 L31.8 38.2 L32.2 46.9 L32.7 51.2 L33.1 51.6 L33.6 49.6 L34.0 46.8 L34.5 43.9 L34.9 41.4 L35.4 39.3 L35.8 37.5 L36.3 36.0 L36.7 34.8 L37.2 33.8 L37.6 32.9 L38.1 32.0 L38.5 31.3 L39.0 30.5 L39.4 29.8 L39.9 29.0 L40.4 28.2 L40.8 27.4 L41.3 26.5 L41.7 25.6 L42.2 24.8 L42.6 24.0 L43.1 23.5 L43.5 23.4 L44.0 23.8 L44.4 24.9 L44.9 26.8 L45.3 29.3 L45.8 32.3 L46.2 35.3 L46.7 37.9 L47.1 39.8 L47.6 41.0 L48.0 41.5 L48.5 41.4 L48.9 40.9 L49.4 40.3 L49.8 39.5 L50.3 38.7 L50.7 38.0 L51.2 37.3 L51.6 36.7 L52.1 36.1 L52.5 35.7 L53.0 35.2 L53.4 34.9 L53.9 34.5 L54.3 34.3 L54.8 34.0 L55.2 33.8 L55.7 33.6 L56.1 33.5 L56.6 33.3';

export function OdfrLogo({ size = 30, className }: { size?: number; className?: string }) {
  const uid = useId().replace(/:/g, '');
  const bgId = `odfr-bg-${uid}`;
  const traceId = `odfr-trace-${uid}`;
  const nodeId = `odfr-node-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <radialGradient id={bgId} cx="36%" cy="26%" r="86%">
          <stop offset="0%" stopColor="#183a34" />
          <stop offset="100%" stopColor="#09151c" />
        </radialGradient>
        <linearGradient id={traceId} x1="7" y1="32" x2="57" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34d399" />
          <stop offset="50%" stopColor="#6ee7b7" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <radialGradient id={nodeId} cx="35%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#fde68a" />
          <stop offset="100%" stopColor="#f59e0b" />
        </radialGradient>
      </defs>
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14.2" fill={`url(#${bgId})`} stroke="#6ee7b7" strokeOpacity="0.30" strokeWidth="1.2" />
      <circle cx="32" cy="32" r="22.7" stroke="#5eead4" strokeOpacity="0.22" strokeWidth="0.95" />
      <ellipse cx="32" cy="32" rx="22.7" ry="7.5" transform="rotate(26 32 32)" stroke="#38bdf8" strokeOpacity="0.26" strokeWidth="0.9" />
      <path d={LOBE_PATH} fill="#2dd4bf" fillOpacity="0.15" stroke="#6ee7b7" strokeOpacity="0.42" strokeWidth="0.95" />
      <line x1="20.8" y1="55.0" x2="43.2" y2="9.0" stroke="#94a3b8" strokeOpacity="0.22" strokeWidth="0.8" />
      <line x1="7.0" y1="32" x2="57.0" y2="32" stroke="#94a3b8" strokeOpacity="0.24" strokeWidth="0.8" />
      <path d={EPR_CURVE_PATH} stroke={`url(#${traceId})`} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="31.51" cy="32" r="3.6" fill="#0e1f1c" />
      <circle cx="31.51" cy="32" r="2.45" fill={`url(#${nodeId})`} />
    </svg>
  );
}
