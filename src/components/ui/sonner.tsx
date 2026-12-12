import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group z-[150]"
      icons={{
        success: (
          <CircleCheckIcon className="size-4 text-teal-600 dark:text-teal-400" />
        ),
        info: (
          <InfoIcon className="size-4 text-blue-600 dark:text-blue-400" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4 text-amber-600 dark:text-amber-400" />
        ),
        error: (
          <OctagonXIcon className="size-4 text-rose-600 dark:text-rose-400" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin text-cyan-600 dark:text-cyan-400" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--toast-bg)",
          "--normal-text": "var(--toast-text)",
          "--normal-border": "var(--toast-border)",
          
          "--success-bg": "var(--toast-success-bg)",
          "--success-border": "var(--toast-success-border)",
          "--success-text": "var(--toast-success-text)",

          "--error-bg": "var(--toast-error-bg)",
          "--error-border": "var(--toast-error-border)",
          "--error-text": "var(--toast-error-text)",

          "--warning-bg": "var(--toast-warning-bg)",
          "--warning-border": "var(--toast-warning-border)",
          "--warning-text": "var(--toast-warning-text)",

          "--info-bg": "var(--toast-info-bg)",
          "--info-border": "var(--toast-info-border)",
          "--info-text": "var(--toast-info-text)",

          "--border-radius": "12px",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "group-[.toaster]:backdrop-blur-md group-[.toaster]:backdrop-saturate-150 group-[.toaster]:border group-[.toaster]:shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:group-[.toaster]:shadow-[0_8px_30px_rgb(0,0,0,0.25)] group-[.toaster]:rounded-xl group-[.toaster]:p-3.5 group-[.toaster]:font-sans group-[.toaster]:gap-3",
          title: "group-[.toast]:text-sm group-[.toast]:font-bold",
          description: "group-[.toast]:text-xs group-[.toast]:text-slate-500 dark:group-[.toast]:text-slate-400",
          icon: "group-[.toast]:size-4 group-[.toast]:mt-0.5",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
