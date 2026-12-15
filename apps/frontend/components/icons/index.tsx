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
/** Avatar del tutor socrático (40×40) */
export function SocratesAvatar(props: IconProps) {
  return (
    <svg width={40} height={40} viewBox="0 0 40 40" {...base} {...props}>
      <g clipPath="url(#socrates-clip)">
        <path d="M0 20C0 8.95431 8.95431 0 20 0C31.0457 0 40 8.95431 40 20C40 31.0457 31.0457 40 20 40C8.95431 40 0 31.0457 0 20Z" fill="#8FB8DE" fillOpacity={0.3} />
        <path d="M5 40C6 32 12 28 20 28C28 28 34 32 35 40H5Z" fill="#FBF7EF" stroke="#1F4E8C" strokeWidth={1.4} strokeLinejoin="round" />
        <path d="M13 31L20 40L27 31" stroke="#1F4E8C" strokeWidth={1.2} strokeLinecap="round" />
        <path d="M12.5 17C12.5 25 15.5 29.5 20 29.5C24.5 29.5 27.5 25 27.5 17H12.5Z" fill="#EADCC3" stroke="#1F4E8C" strokeWidth={1.4} strokeLinejoin="round" />
        <path d="M13 15C13 13.1435 13.7375 11.363 15.0503 10.0503C16.363 8.7375 18.1435 8 20 8C21.8565 8 23.637 8.7375 24.9497 10.0503C26.2625 11.363 27 13.1435 27 15V18C27 20 25.5 21.5 24 22.2C21.5 21.2 18.5 21.2 16 22.2C14.5 21.5 13 20 13 18V15Z" fill="#FBF7EF" stroke="#1F4E8C" strokeWidth={1.4} strokeLinejoin="round" />
        <path d="M12.5 13.5C14 8.5 17.5 6.5 20 6.5C22.5 6.5 26 8.5 27.5 13.5" stroke="#B5532F" strokeWidth={2} strokeLinecap="round" />
        <path d="M16.5004 9.60039C17.1079 9.60039 17.6004 9.1079 17.6004 8.50039C17.6004 7.89288 17.1079 7.40039 16.5004 7.40039C15.8929 7.40039 15.4004 7.89288 15.4004 8.50039C15.4004 9.1079 15.8929 9.60039 16.5004 9.60039Z" fill="#B5532F" />
        <path d="M23.5004 9.60039C24.1079 9.60039 24.6004 9.1079 24.6004 8.50039C24.6004 7.89288 24.1079 7.40039 23.5004 7.40039C22.8929 7.40039 22.4004 7.89288 22.4004 8.50039C22.4004 9.1079 22.8929 9.60039 23.5004 9.60039Z" fill="#B5532F" />
        <path d="M16 15.1992H18.6M21.4 15.1992H24" stroke="#1F4E8C" strokeWidth={1.3} strokeLinecap="round" />
        <path d="M17.3 18.0004C17.7418 18.0004 18.1 17.6422 18.1 17.2004C18.1 16.7586 17.7418 16.4004 17.3 16.4004C16.8582 16.4004 16.5 16.7586 16.5 17.2004C16.5 17.6422 16.8582 18.0004 17.3 18.0004Z" fill="#1F4E8C" />
        <path d="M22.7004 18.0004C23.1422 18.0004 23.5004 17.6422 23.5004 17.2004C23.5004 16.7586 23.1422 16.4004 22.7004 16.4004C22.2586 16.4004 21.9004 16.7586 21.9004 17.2004C21.9004 17.6422 22.2586 18.0004 22.7004 18.0004Z" fill="#1F4E8C" />
      </g>
      <defs>
        <clipPath id="socrates-clip">
          <circle cx={20} cy={20} r={20} />
        </clipPath>
      </defs>
    </svg>
  );
}

/** Globo de diálogo de "Elige tu respuesta" (21×18) */
export function ChatIcon(props: IconProps) {
  return (
    <svg width={21} height={18} viewBox="0 0 21 18" {...base} {...props}>
      <path d="M2.10887 4.66769C2.10887 3.90993 2.40894 3.1832 2.94308 2.64738C3.47721 2.11157 4.20165 1.81055 4.95703 1.81055H15.2104C15.9658 1.81055 16.6903 2.11157 17.2244 2.64738C17.7585 3.1832 18.0586 3.90993 18.0586 4.66769V11.5248C18.0586 12.2826 17.7585 13.0093 17.2244 13.5451C16.6903 14.081 15.9658 14.382 15.2104 14.382H7.8052L3.24814 17.8105V14.382C2.80625 14.0644 2.46418 13.6267 2.2623 13.1204C2.06043 12.6141 2.00719 12.0605 2.10887 11.5248V4.66769Z"
        stroke="currentColor" strokeWidth={1.43959} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Provisional: reemplazar por el SVG exacto de Figma ("Carga completa · Variables")
export function CheckCircleIcon(props: IconProps) {
  return (
    <svg width={40} height={40} viewBox="0 0 40 40" {...base} {...props}>
      <circle cx="20" cy="20" r="16" stroke="currentColor" strokeWidth={2.5} />
      <path d="M13 20.5L17.5 25L27 15.5" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Ícono de foco del Status de retroalimentación (Figma)
export function LightbulbIcon(props: IconProps) {
  return (
    <svg width={20} height={20} viewBox="0 0 20 20" {...base} {...props}>
      <path
        d="M7.99631 17.4893H11.994M9.99515 2.49805C8.94634 2.49805 7.92412 2.82804 7.07329 3.44129C6.22246 4.05453 5.58614 4.91994 5.25448 5.91493C4.92282 6.90991 4.91263 7.98402 5.22535 8.98512C5.53807 9.98622 6.15784 10.8635 6.99689 11.4928V13.4917C6.99689 13.7567 7.10218 14.0109 7.28961 14.1984C7.47704 14.3858 7.73124 14.4911 7.99631 14.4911H11.994C12.259 14.4911 12.5133 14.3858 12.7007 14.1984C12.8881 14.0109 12.9934 13.7567 12.9934 13.4917V11.4928C13.8324 10.8635 14.4522 9.98622 14.7649 8.98512C15.0777 7.98402 15.0675 6.90991 14.7358 5.91493C14.4042 4.91994 13.7678 4.05453 12.917 3.44129C12.0662 2.82804 11.044 2.49805 9.99515 2.49805Z"
        stroke="currentColor" strokeWidth={1.79896} strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  );
}

// Check de la insignia "Fundamentos completados" (Figma)
export function CheckIcon(props: IconProps) {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" {...base} {...props}>
      <path
        d="M3.59961 8.39922L6.39961 11.1992L12.3996 5.19922"
        stroke="currentColor" strokeWidth={1.44} strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  );
}