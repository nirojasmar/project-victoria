import type { ReactNode, SVGProps } from "react";

export interface GameIconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  size?: number;
  children?: ReactNode;
}

function Icon({ size = 16, children, ...rest }: GameIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function FiscalIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 7h18v10H3z" />
      <path d="M3 10h18" />
      <circle cx="16.5" cy="13.5" r="1" />
    </Icon>
  );
}

export function GdpIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 19V5M4 19h16" />
      <path d="m7 15 4-4 3 2 5-6" />
      <path d="M16 7h3v3" />
    </Icon>
  );
}

export function InflationIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
      <circle cx="12" cy="12" r="6" />
      <path d="M9.5 12a2.5 2.5 0 0 1 5 0" />
    </Icon>
  );
}

export function StabilityIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6z" />
      <path d="m9 12 2 2 4-4" />
    </Icon>
  );
}

export function OrderIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3 5 6v5c0 4.5 2.8 7.6 7 10 4.2-2.4 7-5.5 7-10V6z" />
      <path d="M12 8v5M9.5 10.5h5" />
    </Icon>
  );
}

export function ScienceIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M9 3h6M10 3v5l-5 9a3 3 0 0 0 2.6 4.5h8.8A3 3 0 0 0 19 17l-5-9V3" />
      <path d="M8 14h8" />
    </Icon>
  );
}

export function EconomyIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 19V5M4 19h16" />
      <path d="M8 15v-4M12 15V8M16 15v-6M20 15V6" />
    </Icon>
  );
}

export function ReformsIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 10 12 4l9 6" />
      <path d="M5 10v9M9.5 10v9M14.5 10v9M19 10v9M3 19h18" />
    </Icon>
  );
}

export function CabinetIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 8h16v11H4z" />
      <path d="M9 8V5h6v3M4 13h16M10 13v2h4v-2" />
    </Icon>
  );
}

export function JournalIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
      <path d="M5 17a3 3 0 0 1 3-3h11M9 8h6M9 11h4" />
    </Icon>
  );
}

export function InboxIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 5h16v14H4z" />
      <path d="M4 13h4l2 2h4l2-2h4" />
    </Icon>
  );
}

export function ChartsIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 19V5M4 19h16" />
      <path d="m7 15 3-4 3 2 4-6" />
    </Icon>
  );
}

export function TechIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <rect x="7" y="7" width="10" height="10" rx="1" />
      <path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4" />
    </Icon>
  );
}

export function ResourcesIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="m12 3 7 4v8l-7 6-7-6V7z" />
      <path d="M12 3v8M5 7l7 4 7-4M12 11v10" />
    </Icon>
  );
}

export function DiplomacyIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
    </Icon>
  );
}

export function CyberIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <rect x="4" y="5" width="16" height="12" rx="2" />
      <path d="M8 21h8M12 17v4M8 9h8M8 12h5" />
    </Icon>
  );
}

export function BuildLensIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 20h16M6 20V9l6-4 6 4v11" />
      <path d="M10 20v-5h4v5" />
    </Icon>
  );
}

export function AlertIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4 3 20h18z" />
      <path d="M12 10v4M12 17h.01" />
    </Icon>
  );
}

export function ExpandIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />
    </Icon>
  );
}

export function CollapseIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5" />
    </Icon>
  );
}

export function PlayIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="m7 4 13 8-13 8z" />
    </Icon>
  );
}

export function PauseIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M8 5v14M16 5v14" />
    </Icon>
  );
}

export function SaveIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 4h11l3 3v13H5z" />
      <path d="M8 4v5h7V4M8 20v-6h8v6" />
    </Icon>
  );
}

export function GlossaryIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
      <path d="M9 8h6M9 12h6" />
    </Icon>
  );
}

export function MenuIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Icon>
  );
}

export function StepIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="m6 5 9 7-9 7zM18 5v14" />
    </Icon>
  );
}

export function CloseIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  );
}

export function ChevronIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="m9 6 6 6-6 6" />
    </Icon>
  );
}

export function TrendUpIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 17 10 11l4 4 6-8M15 7h5v5" />
    </Icon>
  );
}

export function TrendDownIcon(props: GameIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 7 10 13l4-4 6 8M15 17h5v-5" />
    </Icon>
  );
}
