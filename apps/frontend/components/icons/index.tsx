import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const base = { fill: "none", "aria-hidden": true } as const;

export function ArrowRightIcon(props: IconProps) {
  return (
    <svg width={21} height={18} viewBox="0 0 21 18" {...base} {...props}>
      <path d="M5.44141 9.99969H15.4358M11.438 13.9974L15.4358 9.99969L11.438 6.00195"
        stroke="currentColor" strokeWidth={1.79898} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <svg width={21} height={18} viewBox="0 0 21 18" {...base} {...props}>
      <path d="M15.4358 9.99969H5.44141M9.43915 13.9974L5.44141 9.99969L9.43915 6.00195"
        stroke="currentColor" strokeWidth={1.79898} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Flecha pequeña de "Todos los cuadernos" (16px) */
export function BackIcon(props: IconProps) {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" {...base} {...props}>
      <path d="M12 8.00078H4M7.2 11.2008L4 8.00078L7.2 4.80078"
        stroke="currentColor" strokeWidth={1.44} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Columna del logo ThinkAgora */
export function LogoColumnIcon(props: IconProps) {
  return (
    <svg width={20} height={28} viewBox="0 0 20 28" {...base} {...props}>
      <path d="M1 2.00586H18.9898M2.99887 5.00416H16.991M4.99774 5.00416V22.994M9.99492 5.00416V22.994M14.9921 5.00416V22.994M2.99887 22.994H16.991M1 25.9923H18.9898"
        stroke="currentColor" strokeWidth={1.5991} />
    </svg>
  );
}

/** Ícono de información (20px) */
export function InfoIcon(props: IconProps) {
  return (
    <svg width={20} height={20} viewBox="0 0 20 20" {...base} {...props}>
      <path d="M9.99399 8.99457V13.492M9.99399 6.59596V6.6959M9.99399 2.99805C9.07527 2.99805 8.16554 3.179 7.31676 3.53058C6.46797 3.88216 5.69674 4.39748 5.04711 5.04711C4.39748 5.69674 3.88216 6.46797 3.53058 7.31676C3.179 8.16554 2.99805 9.07527 2.99805 9.99399C2.99805 10.9127 3.179 11.8224 3.53058 12.6712C3.88216 13.52 4.39748 14.2912 5.04711 14.9409C5.69674 15.5905 6.46797 16.1058 7.31676 16.4574C8.16554 16.809 9.07527 16.9899 9.99399 16.9899C11.8494 16.9899 13.6289 16.2529 14.9409 14.9409C16.2529 13.6289 16.9899 11.8494 16.9899 9.99399C16.9899 8.13855 16.2529 6.3591 14.9409 5.04711C13.6289 3.73512 11.8494 2.99805 9.99399 2.99805Z"
        stroke="currentColor" strokeWidth={1.79896} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Libro del cuaderno activo en la barra lateral (22×24) */
export function BookIcon(props: IconProps) {
  return (
    <svg width={22} height={24} viewBox="0 0 22 24" {...base} {...props}>
      <path d="M4.44727 17.4866C4.44727 16.8046 4.77144 16.1505 5.34848 15.6683C5.92551 15.186 6.70814 14.9151 7.52419 14.9151H20.4473M4.44727 5.14369C4.44727 4.46171 4.77144 3.80766 5.34848 3.32542C5.92551 2.84318 6.70814 2.57227 7.52419 2.57227H20.4473V18.0008H7.52419C6.70814 18.0008 5.92551 18.2718 5.34848 18.754C4.77144 19.2362 4.44727 19.8903 4.44727 20.5723V5.14369Z"
        stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}