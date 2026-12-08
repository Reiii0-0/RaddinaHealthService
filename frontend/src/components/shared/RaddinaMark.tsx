import type { SVGProps } from 'react';

/** Raddina's apothecary mark: a mortar, pestle, and leaf in one compact sign. */
export function RaddinaMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" {...props}>
      <path
        d="M8 16.5h16l-1.35 7.1a3 3 0 0 1-2.95 2.45h-7.4a3 3 0 0 1-2.95-2.45L8 16.5Z"
        fill="currentColor"
      />
      <path d="M6.5 15h19M11 28h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="m21.5 5-7 9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path
        d="M19.4 7.7c.3-2.6 2.7-4.3 5.8-4.2-.2 3-2.1 5.1-4.9 5.3"
        fill="currentColor"
      />
      <path d="M20.1 7.3 17.8 10" stroke="currentColor" strokeOpacity=".48" strokeWidth=".9" strokeLinecap="round" />
    </svg>
  );
}
