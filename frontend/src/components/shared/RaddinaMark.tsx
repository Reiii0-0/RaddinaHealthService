import type { ImgHTMLAttributes } from 'react';

const variants = {
  primary: 'raddina-approved-footer.png',
  reverse: 'raddina-approved-navbar.png',
} as const;

type RaddinaMarkProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'width' | 'height'> & {
  variant?: keyof typeof variants;
};

export function RaddinaMark({ variant = 'primary', alt = '', ...props }: RaddinaMarkProps) {
  return <img {...props} alt={alt} src={`${import.meta.env.BASE_URL}brand/${variants[variant]}`} width={769} height={223} />;
}
