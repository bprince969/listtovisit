import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function base(children: React.ReactNode, props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      width={20}
      height={20}
      {...props}
    >
      {children}
    </svg>
  );
}

export const HomeIcon = (p: IconProps) =>
  base(
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
      <path d="M9 21v-6h6v6" />
    </>,
    p
  );

export const BuildingIcon = (p: IconProps) =>
  base(
    <>
      <rect x="4" y="3" width="16" height="18" rx="1" />
      <path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1" />
      <path d="M10 21v-4h4v4" />
    </>,
    p
  );

export const PostIcon = (p: IconProps) =>
  base(
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M8 9h8M8 13h8M8 17h4" />
    </>,
    p
  );

export const UsersIcon = (p: IconProps) =>
  base(
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <path d="M16 8.5a3 3 0 1 1 0 5.9" />
      <path d="M21 20c0-2.6-1.9-4.8-4.5-5.6" />
    </>,
    p
  );

export const CalendarIcon = (p: IconProps) =>
  base(
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </>,
    p
  );

export const ChartIcon = (p: IconProps) =>
  base(
    <>
      <path d="M4 20V10M11 20V4M18 20v-7" />
      <path d="M3 20h18" />
    </>,
    p
  );

export const PlugIcon = (p: IconProps) =>
  base(
    <>
      <path d="M9 2v4M15 2v4" />
      <path d="M7 6h10l-1 6a5 5 0 0 1-8 0Z" />
      <path d="M12 16v2a3 3 0 0 1-3 3H7" />
    </>,
    p
  );

export const WalletIcon = (p: IconProps) =>
  base(
    <>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10h18" />
      <path d="M16 14h2" />
    </>,
    p
  );

export const SettingsIcon = (p: IconProps) =>
  base(
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </>,
    p
  );

export const MenuIcon = (p: IconProps) =>
  base(
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </>,
    p
  );

export const CloseIcon = (p: IconProps) =>
  base(
    <>
      <path d="M6 6l12 12M18 6 6 18" />
    </>,
    p
  );

export const MoreIcon = (p: IconProps) =>
  base(
    <>
      <circle cx="5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="19" cy="12" r="1.5" />
    </>,
    p
  );

export const ChevronRightIcon = (p: IconProps) => base(<path d="M9 6l6 6-6 6" />, p);

export const CheckIcon = (p: IconProps) => base(<path d="M5 13l4 4L19 7" />, p);

export const LockIcon = (p: IconProps) =>
  base(
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 1 1 8 0v4" />
    </>,
    p
  );

export const ChevronDownIcon = (p: IconProps) => base(<path d="M6 9l6 6 6-6" />, p);

export const LogoutIcon = (p: IconProps) =>
  base(
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </>,
    p
  );

export const PlusIcon = (p: IconProps) => base(<path d="M12 5v14M5 12h14" />, p);

export const SparkleIcon = (p: IconProps) =>
  base(
    <>
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4" />
      <path d="M12 8a4 4 0 0 0 4 4 4 4 0 0 0-4 4 4 4 0 0 0-4-4 4 4 0 0 0 4-4Z" />
    </>,
    p
  );

export const PhoneIcon = (p: IconProps) =>
  base(<path d="M4 5c0 8.284 6.716 15 15 15l2-4-5-2-2 2a12 12 0 0 1-6-6l2-2-2-5Z" />, p);

export const TrendUpIcon = (p: IconProps) =>
  base(
    <>
      <path d="M3 17l6-6 4 4 7-8" />
      <path d="M15 7h5v5" />
    </>,
    p
  );

export const AlertIcon = (p: IconProps) =>
  base(
    <>
      <path d="M12 9v4" />
      <path d="M10.3 3.9 1.9 18a1.6 1.6 0 0 0 1.4 2.5h17.4a1.6 1.6 0 0 0 1.4-2.5L13.7 3.9a1.6 1.6 0 0 0-2.8 0Z" />
      <path d="M12 16h.01" />
    </>,
    p
  );

export const TargetIcon = (p: IconProps) =>
  base(
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </>,
    p
  );

export const FunnelIcon = (p: IconProps) =>
  base(
    <>
      <path d="M4 4h16l-6 8v6l-4 2v-8Z" />
    </>,
    p
  );
