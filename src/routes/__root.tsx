import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { installSmoothWheel } from "../lib/smooth-wheel";
import { blockFileAccess, FILE_BLOCK_BOOT } from "../lib/block-file-access";
import { registerPwa } from "../lib/pwa";
import { watchAdminSession } from "../lib/auth/admin-session";
import { Toaster } from "../components/ui/sonner";
import { OfflineGate } from "../components/OfflineScreen";
import { NotFoundPage } from "../components/NotFoundPage";

function NotFoundComponent() {
  return <NotFoundPage layout="full" />;
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "BeyondSAT — Master the Digital SAT" },
      {
        name: "description",
        content:
          "Practice like it's test day. Track your progress. Reach your goal score with BeyondSAT's Digital SAT prep.",
      },
      { property: "og:title", content: "BeyondSAT — Master the Digital SAT" },
      {
        property: "og:description",
        content:
          "Practice like it's test day. Track your progress. Reach your goal score with BeyondSAT's Digital SAT prep.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "BeyondSAT — Master the Digital SAT" },
      {
        name: "twitter:description",
        content:
          "Practice like it's test day. Track your progress. Reach your goal score with BeyondSAT's Digital SAT prep.",
      },
      {
        property: "og:image",
        content: "/pwa-512x512.png",
      },
      {
        name: "twitter:image",
        content: "/pwa-512x512.png",
      },
      { name: "theme-color", content: "#0b0761" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "BeyondSAT" },
      { name: "application-name", content: "BeyondSAT" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      /* SVG first for browsers that take it, .ico as the fallback the rest ask
         for by default. */
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Geist+Mono:wght@300..700&family=Geist:wght@300..800&family=Montserrat:ital,wght@0,300..800;1,300..800&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: FILE_BLOCK_BOOT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  blockFileAccess();

  useEffect(() => {
    registerPwa();
    const stopWheel = installSmoothWheel();
    const stopAdmin = watchAdminSession();
    return () => {
      stopWheel();
      stopAdmin();
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <OfflineGate />
      <Toaster position="top-center" />
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
    </QueryClientProvider>
  );
}
