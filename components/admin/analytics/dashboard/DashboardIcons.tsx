/** Line icons for the Analytics Dashboard cards (stroke = currentColor). */
const Svg = ({ children, size = 30 }: { children: React.ReactNode; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const MegaphoneIcon = () => (
  <Svg>
    <path d="M3 11v2a1 1 0 001 1h2l4 4V6L6 10H4a1 1 0 00-1 1zM14 8.5a5 5 0 010 7M17 6a8.5 8.5 0 010 12" />
  </Svg>
);
export const PeopleIcon = () => (
  <Svg>
    <circle cx="9" cy="8" r="3.2" />
    <circle cx="17" cy="9" r="2.6" />
    <path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M15 14.8c3 .1 6 1.9 6 5.2" />
  </Svg>
);
export const ClipboardCheckIcon = () => (
  <Svg>
    <path d="M9 4h6v3H9zM8 5.5H6a1 1 0 00-1 1V20a1 1 0 001 1h12a1 1 0 001-1V6.5a1 1 0 00-1-1h-2M9 14l2 2 4-4" />
  </Svg>
);
export const DollarIcon = () => (
  <Svg>
    <circle cx="12" cy="12" r="9" />
    <path d="M14.8 9.2c-.5-1-1.6-1.6-2.8-1.6-1.6 0-2.8.9-2.8 2.1 0 2.9 5.8 1.6 5.8 4.6 0 1.2-1.3 2.1-3 2.1-1.3 0-2.5-.6-3-1.7M12 6v1.6M12 16.4V18" />
  </Svg>
);
export const PlayBoxIcon = () => (
  <Svg size={22}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" />
  </Svg>
);
export const LayersIcon = () => (
  <Svg size={22}>
    <path d="M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5" />
  </Svg>
);
export const BarChartIcon = () => (
  <Svg size={22}>
    <path d="M5 20V12M10 20V8M15 20v-5M20 20V5" />
  </Svg>
);
