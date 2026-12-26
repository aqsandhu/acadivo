import { cn } from "@/lib/utils";

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden className={cn("relative overflow-hidden rounded-lg bg-muted after:absolute after:inset-0 after:-translate-x-full after:animate-[shimmer_1.6s_infinite] after:bg-gradient-to-r after:from-transparent after:via-card/70 after:to-transparent rtl:after:[animation-direction:reverse]", className)} {...props} />;
}
