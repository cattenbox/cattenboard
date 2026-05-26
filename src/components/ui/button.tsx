import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-[color:var(--theme)] focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] active:not-aria-[haspopup]:translate-y-px disabled:cursor-not-allowed disabled:pointer-events-auto disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&.active]:border-[color:var(--theme)] [&.active]:bg-[color:var(--theme)] [&.active]:text-white [&.active]:hover:bg-[color:var(--theme-dark)] [&.primary-button]:border-[color:var(--theme)] [&.primary-button]:bg-[color:var(--theme)] [&.primary-button]:text-white [&.primary-button]:shadow-[0_10px_22px_rgba(var(--theme-rgb),0.20)] [&.primary-button]:hover:bg-[color:var(--theme-dark)] [&.primary-button]:hover:text-white [&.ghost-button]:border-[rgba(var(--theme-rgb),0.24)] [&.ghost-button]:bg-white [&.ghost-button]:text-[color:var(--theme)] [&.ghost-button]:hover:bg-[rgba(var(--theme-rgb),0.08)] [&.ghost-button]:hover:text-[color:var(--theme-dark)] [&.icon-button]:border-[rgba(var(--theme-rgb),0.20)] [&.icon-button]:bg-white [&.icon-button]:text-[color:var(--theme)] [&.icon-button]:hover:bg-[rgba(var(--theme-rgb),0.08)] [&.icon-button]:hover:text-[color:var(--theme-dark)] [&.nav-button]:border-[rgba(var(--theme-rgb),0.24)] [&.nav-button]:bg-white [&.nav-button]:text-[color:var(--theme)] [&.nav-button]:hover:bg-[rgba(var(--theme-rgb),0.08)] [&.nav-button]:hover:text-[color:var(--theme-dark)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "border-[color:var(--theme)] bg-[color:var(--theme)] text-white shadow-[0_10px_22px_rgba(var(--theme-rgb),0.20)] hover:bg-[color:var(--theme-dark)] hover:text-white [a]:hover:bg-[color:var(--theme-dark)]",
        outline:
          "border-[rgba(var(--theme-rgb),0.28)] bg-white text-[color:var(--theme)] hover:border-[rgba(var(--theme-rgb),0.42)] hover:bg-[rgba(var(--theme-rgb),0.08)] hover:text-[color:var(--theme-dark)] aria-expanded:border-[rgba(var(--theme-rgb),0.42)] aria-expanded:bg-[rgba(var(--theme-rgb),0.10)] aria-expanded:text-[color:var(--theme-dark)]",
        secondary:
          "border-[rgba(var(--theme-rgb),0.16)] bg-[rgba(var(--theme-rgb),0.10)] text-[color:var(--theme)] hover:bg-[rgba(var(--theme-rgb),0.16)] hover:text-[color:var(--theme-dark)] aria-expanded:bg-[rgba(var(--theme-rgb),0.16)] aria-expanded:text-[color:var(--theme-dark)]",
        ghost:
          "text-[color:var(--theme)] hover:bg-[rgba(var(--theme-rgb),0.08)] hover:text-[color:var(--theme-dark)] aria-expanded:bg-[rgba(var(--theme-rgb),0.10)] aria-expanded:text-[color:var(--theme-dark)]",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-[color:var(--theme)] underline-offset-4 hover:text-[color:var(--theme-dark)] hover:underline",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
