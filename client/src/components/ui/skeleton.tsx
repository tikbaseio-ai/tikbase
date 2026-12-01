import { cn } from "@/lib/utils"

/** Quiet shimmer on a muted block. Reduced-motion users get a static block. */
function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("relative overflow-hidden rounded-md bg-muted", className)}
      aria-hidden="true"
      {...props}
    >
      <div className="absolute inset-0 shimmer" />
    </div>
  )
}

export { Skeleton }
