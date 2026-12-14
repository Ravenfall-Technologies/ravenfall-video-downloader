interface BrandIconProps {
  size?: number;
  className?: string;
}

export function BrandIcon({ size = 34, className }: BrandIconProps) {
  return (
    <img
      src="./ravenfall-icon.svg"
      alt="Ravenfall Video Downloader"
      width={size}
      height={size}
      className={className}
      draggable={false}
      style={{ display: 'block', flexShrink: 0 }}
    />
  );
}
