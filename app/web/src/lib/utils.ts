import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** shadcn/ui convention: class merger used by all copied-in components. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
