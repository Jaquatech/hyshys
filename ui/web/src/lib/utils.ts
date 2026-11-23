import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

// Joins class names and resolves Tailwind conflicts (later classes win).
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

// The text to show for a failed call. ApiError carries the server's message.
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}
